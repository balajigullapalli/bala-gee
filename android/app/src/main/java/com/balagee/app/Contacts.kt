package com.balagee.app

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.provider.ContactsContract
import org.json.JSONArray
import org.json.JSONObject

/** Reads the phone's own contacts so "call Amma" works without typing anything into the app. */
object Contacts {
    fun loadJson(ctx: Context): String {
        if (ctx.checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) return "[]"
        val byId = LinkedHashMap<Long, JSONObject>()
        try {
            ctx.contentResolver.query(
                ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                arrayOf(
                    ContactsContract.CommonDataKinds.Phone.CONTACT_ID,
                    ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                    ContactsContract.CommonDataKinds.Phone.NUMBER,
                    ContactsContract.CommonDataKinds.Phone.IS_SUPER_PRIMARY
                ), null, null, null
            )?.use { c ->
                while (c.moveToNext()) {
                    val id = c.getLong(0)
                    val name = c.getString(1) ?: continue
                    val number = c.getString(2) ?: continue
                    val o = byId.getOrPut(id) { JSONObject().put("name", name).put("aliases", JSONArray()) }
                    if (!o.has("phone") || c.getInt(3) == 1) o.put("phone", number)
                }
            }
            ctx.contentResolver.query(
                ContactsContract.CommonDataKinds.Email.CONTENT_URI,
                arrayOf(ContactsContract.CommonDataKinds.Email.CONTACT_ID, ContactsContract.CommonDataKinds.Email.ADDRESS),
                null, null, null
            )?.use { c ->
                while (c.moveToNext()) {
                    val o = byId[c.getLong(0)] ?: continue
                    if (!o.has("email")) o.put("email", c.getString(1))
                }
            }
        } catch (e: Exception) {
            return "[]"
        }
        val arr = JSONArray()
        byId.values.forEach { arr.put(it) }
        return arr.toString()
    }

    fun count(json: String): Int = try { JSONArray(json).length() } catch (e: Exception) { 0 }
}
