package com.example.mydays

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/// 闹钟不跨重启：开机后按上次同步的列表重排。
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED) Bridge.rescheduleAfterBoot(context)
    }
}
