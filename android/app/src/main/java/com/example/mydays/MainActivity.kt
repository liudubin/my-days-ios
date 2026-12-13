package com.example.mydays

import android.annotation.SuppressLint
import android.os.Bundle
import android.view.View
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.addCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

/// 一屏一个 WebView，加载打进 assets 的 www/index.html（Mini App 的离线 bundle）。
/// 页面自己用 100dvh 和 flex 铺满，系统栏和键盘由这里的 insets 让出来。
class MainActivity : AppCompatActivity() {
    private lateinit var webView: WebView
    private lateinit var bridge: Bridge

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)

        bridge = Bridge(this)
        webView = WebView(this)
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true // localStorage：重启后数据仍在
        webView.settings.textZoom = 100 // 页面自己按屏宽适配；再叠系统字体缩放会把大数字撑出卡片
        webView.settings.allowFileAccess = false
        webView.settings.allowContentAccess = false
        webView.addJavascriptInterface(bridge, "AndroidBridge")
        bridge.attach(webView)
        webView.webViewClient = WebViewClient()
        setContentView(webView)

        // 边到边：WebView 铺满整屏，状态栏 / 导航栏 / 挖孔 / 键盘的 insets 作为 padding 让出来。
        ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime(),
            )
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(webView)

        onBackPressedDispatcher.addCallback(this) {
            if (webView.canGoBack()) webView.goBack() else { isEnabled = false; onBackPressedDispatcher.onBackPressed() }
        }

        webView.loadUrl("file:///android_asset/www/index.html")
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        val granted = grantResults.firstOrNull() == android.content.pm.PackageManager.PERMISSION_GRANTED
        if (requestCode == Bridge.REQUEST_CALENDAR) bridge.onCalendarPermission(granted)
        if (requestCode == Bridge.REQUEST_NOTIFICATIONS) bridge.onNotificationPermission(granted)
    }

    override fun onDestroy() {
        webView.removeJavascriptInterface("AndroidBridge")
        (webView.parent as? View)?.let { (it as? android.view.ViewGroup)?.removeView(webView) }
        webView.destroy()
        super.onDestroy()
    }
}
