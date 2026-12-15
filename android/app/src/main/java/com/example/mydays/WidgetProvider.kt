package com.example.mydays

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.os.Build
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

/// 桌面小组件：读 App 存的列表，按 App 的顺序取最前面的日子（今天和以后最近的，否则最近过去的）。
/// 和 App 同进程同 UID，直接读同一份 SharedPreferences，不需要跨进程的东西。
class WidgetProvider : AppWidgetProvider() {
    companion object {
        private val TONES = mapOf(
            "#4F6BFF" to 0xFF4F6BFF, "#FF6B4A" to 0xFFFF6B4A, "#F59E0B" to 0xFFF59E0B,
            "#10B981" to 0xFF10B981, "#8B5CF6" to 0xFF8B5CF6, "#0EA5B7" to 0xFF0EA5B7,
        )

        /** 列表变了就叫一下：把桌面上所有实例重画。 */
        fun update(context: Context) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(android.content.ComponentName(context, WidgetProvider::class.java))
            if (ids.isNotEmpty()) WidgetProvider().onUpdate(context, manager, ids) // onUpdate 是实例方法，provider 无状态，新建一个即可
        }

        private fun startOfDay(time: Long): Long = Calendar.getInstance().apply {
            timeInMillis = time; set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
        }.timeInMillis

        private fun day(time: Long): String = SimpleDateFormat("M月d日 EEEE", Locale.getDefault()).format(Date(time))

        /** 和 App.jsx 里 Board 的排序一样：今天及以后最近的在前，否则最近过去的在前。 */
        fun front(context: Context): JSONObject? {
            val raw = context.getSharedPreferences("fishpocket", Context.MODE_PRIVATE).getString("fp.storage.days.v1", null) ?: return null
            val now = startOfDay(System.currentTimeMillis())
            val items = try { JSONArray(raw) } catch (e: Exception) { return null }
            var best: JSONObject? = null
            var bestKey = Long.MAX_VALUE
            for (i in 0 until items.length()) {
                val item = items.optJSONObject(i) ?: continue
                val date = try { SimpleDateFormat("yyyy-MM-dd", Locale.US).parse(item.optString("date"))?.time } catch (e: Exception) { null } ?: continue
                val offset = Math.round((startOfDay(date) - now) / 86_400_000.0)
                // 排序键：未来的取偏移，过去的取偏移加一个大数（排在所有未来之后，再按近到远）
                val key = if (offset >= 0) offset else -offset + 1_000_000
                if (key < bestKey) { bestKey = key; best = JSONObject(item.toString()).put("_offset", offset) }
            }
            return best
        }
    }

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        val front = front(context)
        for (id in appWidgetIds) appWidgetManager.updateAppWidget(id, render(context, front))
    }

    private fun render(context: Context, item: JSONObject?): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.widget)
        val today = context.getString(R.string.widget_today)
        if (item == null) {
            views.setTextViewText(R.id.widget_title, context.getString(R.string.widget_empty_title))
            views.setTextViewText(R.id.widget_count, "—")
            views.setTextViewText(R.id.widget_date, context.getString(R.string.widget_empty_hint))
            views.setViewVisibility(R.id.widget_tone, android.view.View.INVISIBLE)
        } else {
            val offset = item.optInt("_offset", 0)
            val text = when {
                offset == 0 -> today
                offset > 0 -> context.resources.getQuantityString(R.plurals.widget_days_ahead, offset, offset)
                else -> context.resources.getQuantityString(R.plurals.widget_days_ago, -offset, -offset)
            }
            views.setTextViewText(R.id.widget_title, item.optString("title"))
            views.setTextViewText(R.id.widget_count, text)
            val millis = try { SimpleDateFormat("yyyy-MM-dd", Locale.US).parse(item.optString("date"))?.time } catch (e: Exception) { null }
            views.setTextViewText(R.id.widget_date, millis?.let { day(it) } ?: "")
            views.setViewVisibility(R.id.widget_tone, android.view.View.VISIBLE)
            views.setInt(R.id.widget_tone, "setBackgroundColor", (TONES[item.optString("color")] ?: 0xFF4F6BFF).toInt())
        }
        // 点一下打开 App
        val intent = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE else 0)
        views.setOnClickPendingIntent(R.id.widget_root, PendingIntent.getActivity(context, 0, intent, flags))
        return views
    }
}
