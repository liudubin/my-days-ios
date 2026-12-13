# 桥接方法靠反射调用，开启 minify 时必须保留
-keepclassmembers class com.example.mydays.Bridge {
    @android.webkit.JavascriptInterface <methods>;
}
