package com.ultimatebot.app

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.webkit.CookieManager
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var swipeRefresh: SwipeRefreshLayout
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var lastLoadedUrl: String = BuildConfig.APP_URL
    private var isShowingOfflinePage = false
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    private val bgColor = Color.parseColor("#080B10")
    private val surfaceColor = Color.parseColor("#10151D")
    private val emeraldAccent = Color.parseColor("#10B981")

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = filePathCallback
        filePathCallback = null
        if (callback == null) return@registerForActivityResult

        val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        callback.onReceiveValue(uris)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = bgColor
        window.navigationBarColor = bgColor
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        swipeRefresh = SwipeRefreshLayout(this).apply {
            setBackgroundColor(bgColor)
            setColorSchemeColors(emeraldAccent, Color.parseColor("#34D399"))
            setProgressBackgroundColorSchemeColor(surfaceColor)
            setDistanceToTriggerSync(240)
            setOnChildScrollUpCallback { _, _ ->
                webView.scrollY > 0 || webView.canScrollVertically(-1)
            }
        }

        ViewCompat.setOnApplyWindowInsetsListener(swipeRefresh) { view, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime()
            )
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
            WindowInsetsCompat.CONSUMED
        }

        webView = WebView(this).apply {
            setBackgroundColor(bgColor)
            overScrollMode = View.OVER_SCROLL_NEVER
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false

            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                cacheMode = WebSettings.LOAD_DEFAULT
                mediaPlaybackRequiresUserGesture = false
                allowFileAccess = false
                allowContentAccess = true
                useWideViewPort = true
                loadWithOverviewMode = true
                setSupportZoom(false)
                builtInZoomControls = false
                displayZoomControls = false
                textZoom = 100
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            }

            CookieManager.getInstance().apply {
                setAcceptCookie(true)
                setAcceptThirdPartyCookies(this@apply, true)
            }

            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val uri = request?.url ?: return false
                    val scheme = uri.scheme?.lowercase() ?: return false
                    if (scheme == "http" || scheme == "https") {
                        val appHost = Uri.parse(BuildConfig.APP_URL).host?.lowercase()
                        val targetHost = uri.host?.lowercase()
                        if (!appHost.isNullOrBlank() && !targetHost.isNullOrBlank()) {
                            if (targetHost == appHost || targetHost.endsWith(".$appHost")) {
                                return false
                            }
                        }
                    }
                    // Open WhatsApp (wa.me), tel:, mailto:, or external links in native apps
                    return try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                        true
                    } catch (_: Exception) {
                        true
                    }
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    swipeRefresh.isRefreshing = false
                    if (!url.isNullOrBlank() && !url.startsWith("data:")) {
                        lastLoadedUrl = url
                        isShowingOfflinePage = false
                    }
                    CookieManager.getInstance().flush()
                }

                override fun onReceivedError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    error: WebResourceError?
                ) {
                    if (request?.isForMainFrame == true) {
                        swipeRefresh.isRefreshing = false
                        val failingUrl = request.url?.toString()
                        if (!failingUrl.isNullOrBlank() && !failingUrl.startsWith("data:")) {
                            lastLoadedUrl = failingUrl
                        }
                        if (!isOnline()) {
                            showOfflineFallback()
                        }
                    }
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    this@MainActivity.filePathCallback?.onReceiveValue(null)
                    this@MainActivity.filePathCallback = filePathCallback
                    val intent = fileChooserParams?.createIntent() ?: return false
                    return try {
                        fileChooserLauncher.launch(intent)
                        true
                    } catch (_: Exception) {
                        this@MainActivity.filePathCallback = null
                        false
                    }
                }
            }
        }

        swipeRefresh.addView(webView)
        swipeRefresh.setOnRefreshListener {
            if (isShowingOfflinePage) {
                webView.loadUrl(lastLoadedUrl)
            } else {
                webView.reload()
            }
        }
        setContentView(swipeRefresh)

        registerAutoReconnectObserver()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (isShowingOfflinePage) {
                    finish()
                } else if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    finish()
                }
            }
        })

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            webView.loadUrl(BuildConfig.APP_URL)
        }
    }

    private fun isOnline(): Boolean {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return true
        val net = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(net) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private fun showOfflineFallback() {
        isShowingOfflinePage = true
        val safeTarget = lastLoadedUrl.replace("'", "\\'")
        val html = """
            <!doctype html>
            <html>
            <head>
              <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
              <style>
                body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center;
                       background:#080B10; color:#F1F5F9; font-family:system-ui,-apple-system,sans-serif; padding:20px; }
                .card { max-width:360px; width:100%; border:1px solid rgba(16,185,129,0.28); border-radius:20px;
                        background:#10151D; padding:24px; text-align:center; box-shadow:0 16px 40px rgba(0,0,0,0.45); }
                .badge { display:inline-block; color:#34D399; font-size:12px; font-weight:700; margin-bottom:8px; letter-spacing:0.03em; }
                h1 { margin:0 0 10px; font-size:20px; color:#F1F5F9; }
                p { margin:0 0 18px; font-size:14px; line-height:1.55; color:#94A3B8; }
                button { width:100%; border:none; border-radius:12px; padding:14px 18px; font-size:15px;
                         font-weight:700; background:#10B981; color:#04120B; }
              </style>
            </head>
            <body>
              <div class="card">
                <div class="badge">BOTS STAY ONLINE 24/7</div>
                <h1>You're Offline</h1>
                <p>Your WhatsApp bot remains connected in the cloud while your phone is offline. Reconnect to open your live dashboard.</p>
                <button onclick="window.location.href='$safeTarget'">Tap to Reconnect</button>
              </div>
            </body>
            </html>
        """.trimIndent()
        webView.loadDataWithBaseURL(BuildConfig.APP_URL, html, "text/html", "UTF-8", null)
    }

    private fun registerAutoReconnectObserver() {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                runOnUiThread {
                    if (isShowingOfflinePage) {
                        webView.loadUrl(lastLoadedUrl)
                    }
                }
            }
        }
        networkCallback = cb
        try {
            cm.registerDefaultNetworkCallback(cb)
        } catch (_: Exception) {
            networkCallback = null
        }
    }

    override fun onPause() {
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onStop() {
        CookieManager.getInstance().flush()
        super.onStop()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onDestroy() {
        networkCallback?.let { cb ->
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            try {
                cm?.unregisterNetworkCallback(cb)
            } catch (_: Exception) {
                // ignore
            }
        }
        webView.destroy()
        super.onDestroy()
    }
}
