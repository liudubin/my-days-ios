package com.example.mydays

import android.Manifest
import android.app.Activity
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.content.pm.PackageManager
import android.os.Handler
import android.os.Looper
import android.provider.CalendarContract
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

/// window.fishpocket 的原生侧。页面里的 fishpocket.js 把调用 JSON 发到 post()，这里处理完再用
/// evaluateJavascript 调 window.__fp.resolve / reject 把 Promise 结掉——和 iOS 同一套回执协议。
///
///   storage.get(key)                 → SharedPreferences（值以 JSON 存）
///   storage.set(key, value)          → SharedPreferences
///   calendar.getEvents({from, to})   → CalendarContract，一年内的日程读成 [{title, start(ISO8601)}]；首次弹权限
///   calendar.addEvent({title, start, allDay}) → 系统日历的「新建日程」编辑器
///   notifications.sync(dates, interactive) → 到日子那天早上 9 点的本地通知（AlarmManager → AlarmReceiver）；
///                                           Android 13+ 通知权限只在 interactive 时弹；重启后 BootReceiver 重排
class Bridge(private val activity: Activity) {
    companion object {
        const val REQUEST_CALENDAR = 100
        const val REQUEST_NOTIFICATIONS = 101
        const val CHANNEL = "days"
        private const val PREFIX = "fp.storage."
        private const val KEY_ALARM_ITEMS = "alarm.items"
        private const val KEY_ALARM_IDS = "alarm.ids"
        private const val ACTION_ALARM = "com.example.mydays.ALARM"
        private const val HOUR = 9

        /** 把列表换成一组闹钟：先取消旧的，再排今天 9 点及以后的。重启后也走这里。 */
        fun reschedule(context: Context, items: JSONArray) {
            val prefs = context.getSharedPreferences("fishpocket", Context.MODE_PRIVATE)
            val am = context.getSystemService(AlarmManager::class.java)
            val day = SimpleDateFormat("yyyy-MM-dd", Locale.US)
            prefs.getStringSet(KEY_ALARM_IDS, emptySet()).orEmpty().forEach { id ->
                val pending = PendingIntent.getBroadcast(
                    context, id.hashCode(),
                    Intent(context, AlarmReceiver::class.java).setAction(ACTION_ALARM).putExtra("id", id),
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                )
                am.cancel(pending)
            }
            val ids = HashSet<String>()
            for (i in 0 until items.length()) {
                val item = items.optJSONObject(i) ?: continue
                val id = item.optString("id")
                val midnight = try { day.parse(item.optString("date"))?.time } catch (e: Exception) { null } ?: continue
                val fire = Calendar.getInstance().apply {
                    timeInMillis = midnight
                    set(Calendar.HOUR_OF_DAY, HOUR); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
                }
                if (fire.timeInMillis <= System.currentTimeMillis()) continue
                val intent = Intent(context, AlarmReceiver::class.java).setAction(ACTION_ALARM)
                    .putExtra("id", id).putExtra("title", item.optString("title")).putExtra("text", item.optString("today"))
                val pending = PendingIntent.getBroadcast(context, id.hashCode(), intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
                // 不用精确闹钟（免 Android 12+ 的 SCHEDULE_EXACT_ALARM 权限）；9 点前后差几分钟可接受
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, fire.timeInMillis, pending)
                ids.add(id)
            }
            prefs.edit().putString(KEY_ALARM_ITEMS, items.toString()).putStringSet(KEY_ALARM_IDS, ids).apply()
        }

        /** 开机后把上次那份列表重排一遍（闹钟不跨重启）。 */
        fun rescheduleAfterBoot(context: Context) {
            val prefs = context.getSharedPreferences("fishpocket", Context.MODE_PRIVATE)
            val raw = prefs.getString(KEY_ALARM_ITEMS, null) ?: return
            try { reschedule(context, JSONArray(raw)) } catch (e: Exception) { android.util.Log.w("MyDays", "boot reschedule: ${e.message}") }
        }
    }

    private var webView: WebView? = null
    private val main = Handler(Looper.getMainLooper())
    private val prefs = activity.getSharedPreferences("fishpocket", Activity.MODE_PRIVATE)
    private var afterCalendarPermission: ((Boolean) -> Unit)? = null
    private var afterNotificationPermission: ((Boolean) -> Unit)? = null
    private val iso = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.US)
    private val day = SimpleDateFormat("yyyy-MM-dd", Locale.US)

    fun attach(webView: WebView) { this.webView = webView }

    /// 在 WebView 的 JavaBridge 线程被调用；回主线程才能 evaluateJavascript。
    @JavascriptInterface
    fun post(json: String) {
        try {
            val message = JSONObject(json)
            val id = message.getLong("id")
            val args = message.optJSONArray("args") ?: JSONArray()
            when (message.getString("method")) {
                "storage.get" -> storageGet(id, args)
                "storage.set" -> storageSet(id, args)
                "calendar.getEvents" -> calendarGetEvents(id, args)
                "calendar.addEvent" -> calendarAddEvent(id, args)
                "notifications.sync" -> notificationsSync(id, args)
                else -> reject(id, error("unknown-method"))
            }
        } catch (e: Exception) {
            android.util.Log.w("MyDays", "bridge: ${e.message}")
        }
    }

    // ---- storage ----

    private fun storageGet(id: Long, args: JSONArray) {
        val key = args.optString(0)
        val raw = prefs.getString("$PREFIX$key", null)
        val value = if (raw == null) JSONObject.NULL else JSONTokener(raw).nextValue()
        resolve(id, value)
    }

    private fun storageSet(id: Long, args: JSONArray) {
        val key = args.optString(0)
        val value = args.opt(1) ?: JSONObject.NULL
        prefs.edit().putString("$PREFIX$key", encode(value)).apply()
        if (key == "days.v1") WidgetProvider.update(activity) // 桌面小组件跟着列表变
        resolve(id, JSONObject.NULL)
    }

    // ---- calendar ----

    private fun calendarGetEvents(id: Long, args: JSONArray) {
        val options = args.optJSONObject(0)
        val from = options?.let { date(it.opt("from")) }
        val to = options?.let { date(it.opt("to")) }
        if (from == null || to == null) return reject(id, error("bad-args"))
        withCalendarPermission { granted ->
            if (!granted) return@withCalendarPermission reject(id, error("denied"))
            Thread {
                try {
                    val rows = queryEvents(from, to)
                    main.post { resolve(id, rows) }
                } catch (e: Exception) {
                    android.util.Log.w("MyDays", "calendar query: ${e.message}")
                    main.post { reject(id, error("failed")) }
                }
            }.start()
        }
    }

    private fun queryEvents(from: Long, to: Long): JSONArray {
        val uri = CalendarContract.Instances.CONTENT_URI.buildUpon()
            .appendPath(from.toString()).appendPath(to.toString()).build()
        val projection = arrayOf(CalendarContract.Instances.TITLE, CalendarContract.Instances.BEGIN)
        val rows = JSONArray()
        val seen = HashSet<String>()
        activity.contentResolver.query(uri, projection, null, null, null)?.use { cursor ->
            while (cursor.moveToNext()) {
                val title = cursor.getString(0)?.trim().orEmpty()
                val begin = cursor.getLong(1)
                val start = iso.format(Date(begin))
                if (title.isNotEmpty() && seen.add(title + day.format(Date(begin)))) {
                    rows.put(JSONObject().put("title", title).put("start", start))
                }
            }
        }
        return rows
    }

    private fun calendarAddEvent(id: Long, args: JSONArray) {
        val options = args.optJSONObject(0)
        val title = options?.optString("title")
        val start = options?.let { date(it.opt("start")) }
        if (title.isNullOrBlank() || start == null) return reject(id, error("bad-args"))
        val allDay = options?.optBoolean("allDay") ?: false
        val intent = Intent(Intent.ACTION_INSERT)
            .setData(CalendarContract.Events.CONTENT_URI)
            .putExtra(CalendarContract.Events.TITLE, title)
            .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, start)
            .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, start + if (allDay) 86_400_000L else 3_600_000L)
            .putExtra(CalendarContract.EXTRA_EVENT_ALL_DAY, allDay)
        main.post {
            try {
                activity.startActivity(intent)
                resolve(id, true)
            } catch (e: Exception) {
                reject(id, error("failed"))
            }
        }
    }

    // ---- notifications ----

    private fun notificationsSync(id: Long, args: JSONArray) {
        val items = args.optJSONArray(0) ?: JSONArray()
        val interactive = args.optBoolean(1)
        val needsPermission = Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        when {
            needsPermission && interactive -> {
                afterNotificationPermission = { ok -> if (ok) reschedule(activity, items); resolve(id, ok) }
                ActivityCompat.requestPermissions(activity, arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQUEST_NOTIFICATIONS)
            }
            needsPermission -> resolve(id, false)
            else -> { reschedule(activity, items); resolve(id, true) }
        }
    }

    fun onNotificationPermission(granted: Boolean) {
        afterNotificationPermission?.let { afterNotificationPermission = null; it(granted) }
    }

    private fun withCalendarPermission(next: (Boolean) -> Unit) {
        if (granted()) return next(true)
        afterCalendarPermission = next
        ActivityCompat.requestPermissions(activity, arrayOf(Manifest.permission.READ_CALENDAR), REQUEST_CALENDAR)
    }

    fun onCalendarPermission(granted: Boolean) {
        afterCalendarPermission?.let { afterCalendarPermission = null; it(granted) }
    }

    private fun granted() =
        ContextCompat.checkSelfPermission(activity, Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED

    // ---- 回执 ----

    private fun resolve(id: Long, value: Any) = run("window.__fp.resolve($id, ${encode(value)})")
    private fun reject(id: Long, error: JSONObject) = run("window.__fp.reject($id, $error)")
    private fun run(script: String) { main.post { webView?.evaluateJavascript(script, null) } }

    private fun error(code: String) = JSONObject().put("code", code)

    /** 任何值 → JSON 文本；字符串要加引号，null 要是字面 null。 */
    private fun encode(value: Any?): String = when (value) {
        null, JSONObject.NULL -> "null"
        is String -> JSONObject.quote(value)
        is JSONArray, is JSONObject -> value.toString()
        is Float, is Double -> value.toString()
        is Number -> value.toLong().toString()
        is Boolean -> value.toString()
        else -> "null"
    }

    /** 页面里的 Date 已变成 {__date: 毫秒}；也接受毫秒数字或 ISO 字符串。 */
    private fun date(value: Any?): Long? = when (value) {
        is JSONObject -> if (value.has("__date")) value.optLong("__date") else null
        is Number -> value.toLong()
        is String -> try { iso.parse(value)?.time } catch (e: Exception) { null }
        else -> null
    }
}

