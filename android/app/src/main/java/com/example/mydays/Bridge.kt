package com.example.mydays

import android.Manifest
import android.app.Activity
import android.content.Intent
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
import java.util.Date
import java.util.Locale

/// window.fishpocket 的原生侧。页面里的 fishpocket.js 把调用 JSON 发到 post()，这里处理完再用
/// evaluateJavascript 调 window.__fp.resolve / reject 把 Promise 结掉——和 iOS 同一套回执协议。
///
///   storage.get(key)                 → SharedPreferences（值以 JSON 存）
///   storage.set(key, value)          → SharedPreferences
///   calendar.getEvents({from, to})   → CalendarContract，一年内的日程读成 [{title, start(ISO8601)}]；首次弹权限
///   calendar.addEvent({title, start, allDay}) → 系统日历的「新建日程」编辑器
class Bridge(private val activity: Activity) {
    companion object { const val REQUEST_CALENDAR = 100 }

    private var webView: WebView? = null
    private val main = Handler(Looper.getMainLooper())
    private val prefs = activity.getSharedPreferences("fishpocket", Activity.MODE_PRIVATE)
    private var afterCalendarPermission: ((Boolean) -> Unit)? = null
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

private const val PREFIX = "fp.storage."
