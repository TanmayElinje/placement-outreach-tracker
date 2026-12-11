package org.outreach.tracker

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import java.net.HttpURLConnection
import java.net.URL
import org.json.JSONArray

// Every 15 minutes (Android's shortest), while the tracker can be reached: show the officer's new notices.
// Uses the key the website handed over (App.tsx), since the login itself lapses after 30 idle minutes.
class NoticeJob : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        Thread {
            try { check(this) } catch (e: Exception) { /* not on the office network, or the tracker is down: next time */ }
            jobFinished(params, false)
        }.start()
        return true
    }

    override fun onStopJob(params: JobParameters) = true

    companion object {
        private const val JOB = 1
        private const val CHANNEL = "notices"

        fun start(context: Context) {
            context.getSystemService(JobScheduler::class.java).schedule(
                JobInfo.Builder(JOB, ComponentName(context, NoticeJob::class.java))
                    .setPeriodic(15 * 60 * 1000L)
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPersisted(true)  // survives a phone restart
                    .build())
        }

        fun stop(context: Context) = context.getSystemService(JobScheduler::class.java).cancel(JOB)

        private fun check(context: Context) {
            val prefs = context.getSharedPreferences("app", Context.MODE_PRIVATE)
            val key = prefs.getString("key", null) ?: return
            val base = prefs.getString("url", null)?.trimEnd('/') ?: return
            val after = prefs.getInt("after", 0)
            val http = URL("$base/api/notifications/app?after=$after").openConnection() as HttpURLConnection
            http.connectTimeout = 15000
            http.readTimeout = 15000
            http.setRequestProperty("X-App-Key", key)
            if (http.responseCode != 200) return  // 401: the password was changed; signing in again fixes it
            val notes = JSONArray(http.inputStream.bufferedReader().use { it.readText() })
            val manager = context.getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(NotificationChannel(CHANNEL, "Notifications", NotificationManager.IMPORTANCE_DEFAULT))
            for (i in 0 until notes.length()) {
                val note = notes.getJSONObject(i)
                val id = note.getInt("id")
                val text = note.getString("text")
                val open = Intent(context, MainActivity::class.java).putExtra("link", note.getString("link"))
                manager.notify(id, Notification.Builder(context, CHANNEL)
                    .setSmallIcon(R.drawable.ic_notice)
                    .setContentTitle(text.lineSequence().first())
                    .setContentText(text.lineSequence().drop(1).joinToString(" "))
                    .setStyle(Notification.BigTextStyle().bigText(text))
                    .setContentIntent(PendingIntent.getActivity(context, id, open,
                        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
                    .setAutoCancel(true)
                    .build())
                prefs.edit().putInt("after", id).apply()
            }
        }
    }
}
