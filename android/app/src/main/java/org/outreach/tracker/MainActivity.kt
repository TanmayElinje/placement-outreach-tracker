package org.outreach.tracker

import android.app.Activity
import android.app.AlertDialog
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.print.PrintAttributes
import android.print.PrintManager
import android.provider.MediaStore
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.Toast

// The tracker's own website in a WebView: every screen is the website's, so a website update needs no new APK.
// The app adds only what a WebView can't do by itself: pick screenshots, save CSVs, print, and the back button.
class MainActivity : Activity() {
    private lateinit var web: WebView
    private var picked: ValueCallback<Array<Uri>>? = null
    private val prefs by lazy { getSharedPreferences("app", MODE_PRIVATE) }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        web = WebView(this)
        setContentView(web)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true  // the website keeps list filters in sessionStorage
        web.addJavascriptInterface(Bridge(), "Android")
        web.webViewClient = object : WebViewClient() {
            // Links to other sites (LinkedIn searches and profiles) open in the phone's browser or LinkedIn app.
            override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                if (req.url.host == Uri.parse(prefs.getString("url", "")).host) return false
                startActivity(Intent(Intent.ACTION_VIEW, req.url))
                return true
            }
            override fun onReceivedError(view: WebView, req: WebResourceRequest, err: WebResourceError) {
                if (req.isForMainFrame) askAddress("Couldn't open ${req.url}. Is the phone on the office Wi-Fi, and is the address right?")
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                picked?.onReceiveValue(null)
                picked = callback
                startActivityForResult(Intent(Intent.ACTION_GET_CONTENT).setType("image/*")
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE), 1)
                return true
            }
        }
        val url = prefs.getString("url", null)
        when {
            state != null -> web.restoreState(state)
            url != null -> web.loadUrl(url)
            else -> askAddress(null)
        }
    }

    override fun onSaveInstanceState(state: Bundle) {
        super.onSaveInstanceState(state)
        web.saveState(state)
    }

    @Deprecated("Activity.onBackPressed is fine for a plain Activity")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else super.onBackPressed()
    }

    @Deprecated("Activity.onActivityResult is fine for a plain Activity")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        val clip = data?.clipData
        val uris = when {
            resultCode != RESULT_OK || data == null -> null
            clip != null -> Array(clip.itemCount) { clip.getItemAt(it).uri }
            else -> data.data?.let { arrayOf(it) }
        }
        picked?.onReceiveValue(uris)
        picked = null
    }

    // Asked on first launch, and again whenever the tracker can't be reached (so a new address can be typed).
    private fun askAddress(problem: String?) {
        val box = EditText(this).apply {
            setText(prefs.getString("url", "http://"))
            hint = "http://192.168.1.20:8080"
        }
        AlertDialog.Builder(this)
            .setTitle("Tracker address")
            .setMessage(problem ?: "The address you open the tracker at in a browser.")
            .setView(box)
            .setCancelable(false)
            .setPositiveButton("Open") { _, _ ->
                val url = box.text.toString().trim()
                prefs.edit().putString("url", url).apply()
                web.loadUrl(url)
            }
            .show()
    }

    // Called by the website (frontend/src/api.ts) as window.Android.
    inner class Bridge {
        @JavascriptInterface
        fun saveCsv(name: String, text: String) {
            val file = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, name)
                put(MediaStore.Downloads.MIME_TYPE, "text/csv")
            }
            val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, file)
            uri?.let { contentResolver.openOutputStream(it) }?.use { it.write(("\uFEFF" + text).toByteArray()) }  // BOM for Excel
            runOnUiThread {
                Toast.makeText(this@MainActivity, if (uri != null) "Saved $name in Downloads" else "Couldn't save $name", Toast.LENGTH_LONG).show()
            }
        }

        @JavascriptInterface
        fun print() = runOnUiThread {
            getSystemService(PrintManager::class.java)
                .print("Outreach report", web.createPrintDocumentAdapter("Outreach report"), PrintAttributes.Builder().build())
        }
    }
}
