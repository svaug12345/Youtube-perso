package com.svaug.meschaines

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

// ---------------------------------------------------------------------------------------------
// Les données de l'appli. Tout est rangé dans les SharedPreferences (un petit fichier de
// réglages privé à l'appli), au format JSON. C'est largement suffisant pour quelques centaines
// de vidéos et ça évite une vraie base de données.
// ---------------------------------------------------------------------------------------------

/** Une chaîne suivie. [categoryId] = null → « Sans catégorie » (visible seulement dans « Tout »). */
data class Channel(
    val id: String,            // identifiant YouTube, commence toujours par "UC" (24 caractères)
    var title: String,
    var categoryId: String?,
    var avatar: String?,       // adresse de l'image de profil (peut manquer)
)

/** Une catégorie = un onglet de l'écran principal (ex. « Photo », « Électronique », « Enfants »). */
data class Category(val id: String, var name: String)

/** Une vidéo telle qu'on la lit dans le flux RSS de la chaîne. */
data class Video(
    val id: String,            // identifiant de la vidéo (11 caractères, ex. "dQw4w9WgXcQ")
    val channelId: String,
    val channelTitle: String,
    val title: String,
    val published: Long,       // date de publication, en millisecondes
    val views: Long,
) {
    /** Miniature 16:9 fournie par YouTube (mqdefault = 320×180, sans bandes noires). */
    val thumbnail get() = "https://i.ytimg.com/vi/$id/mqdefault.jpg"
    val url get() = "https://www.youtube.com/watch?v=$id"
}

object Store {
    private lateinit var prefs: SharedPreferences

    /** À appeler une fois au démarrage (dans onCreate de chaque écran, sans risque de doublon). */
    fun init(context: Context) {
        if (!::prefs.isInitialized) prefs = context.applicationContext.getSharedPreferences("data", Context.MODE_PRIVATE)
    }

    // ---------- Chaînes ----------
    fun channels(): MutableList<Channel> = readArray("channels").map { o ->
        Channel(o.getString("id"), o.optString("title"), o.optStringOrNull("cat"), o.optStringOrNull("avatar"))
    }.toMutableList()

    fun saveChannels(list: List<Channel>) = writeArray("channels", list.map { c ->
        JSONObject().put("id", c.id).put("title", c.title).put("cat", c.categoryId).put("avatar", c.avatar)
    })

    // ---------- Catégories ----------
    fun categories(): MutableList<Category> = readArray("categories").map { o ->
        Category(o.getString("id"), o.getString("name"))
    }.toMutableList()

    fun saveCategories(list: List<Category>) = writeArray("categories", list.map { c ->
        JSONObject().put("id", c.id).put("name", c.name)
    })

    // ---------- Vidéos (dernier résultat téléchargé, pour un affichage immédiat au lancement) ----------
    fun videos(): List<Video> = readArray("videos").map(::videoFromJson)
    fun saveVideos(list: List<Video>) = writeArray("videos", list.map(::videoToJson))

    // ---------- « À regarder plus tard » ----------
    fun later(): MutableList<Video> = readArray("later").map(::videoFromJson).toMutableList()
    fun saveLater(list: List<Video>) = writeArray("later", list.map(::videoToJson))

    // ---------- Vidéos déjà vues (on garde seulement les 3000 dernières) ----------
    fun watched(): MutableSet<String> = LinkedHashSet(readArray2("watched"))
    fun saveWatched(set: Set<String>) {
        val kept = set.toList().takeLast(3000)
        prefs.edit().putString("watched", JSONArray(kept).toString()).apply()
    }

    // ---------- Réglages ----------
    var hideWatched: Boolean
        get() = prefs.getBoolean("hideWatched", false)
        set(v) = prefs.edit().putBoolean("hideWatched", v).apply()

    /** Masquer les Shorts (et les directs) : on lit alors une liste spéciale de YouTube, voir YouTube.kt. */
    var hideShorts: Boolean
        get() = prefs.getBoolean("hideShorts", true)
        set(v) = prefs.edit().putBoolean("hideShorts", v).apply()

    var lastRefresh: Long
        get() = prefs.getLong("lastRefresh", 0)
        set(v) = prefs.edit().putLong("lastRefresh", v).apply()

    // ---------- Petits outils JSON ----------
    private fun readArray(key: String): List<JSONObject> {
        val arr = runCatching { JSONArray(prefs.getString(key, "[]")) }.getOrElse { JSONArray() }
        return (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }
    }

    /** Variante pour un tableau de simples textes. */
    private fun readArray2(key: String): List<String> {
        val arr = runCatching { JSONArray(prefs.getString(key, "[]")) }.getOrElse { JSONArray() }
        return (0 until arr.length()).map { arr.optString(it) }
    }

    private fun writeArray(key: String, items: List<JSONObject>) {
        val arr = JSONArray()
        items.forEach { arr.put(it) }
        prefs.edit().putString(key, arr.toString()).apply()
    }

    private fun videoToJson(v: Video) = JSONObject()
        .put("id", v.id).put("ch", v.channelId).put("cht", v.channelTitle)
        .put("t", v.title).put("p", v.published).put("v", v.views)

    private fun videoFromJson(o: JSONObject) = Video(
        o.getString("id"), o.optString("ch"), o.optString("cht"),
        o.optString("t"), o.optLong("p"), o.optLong("v"),
    )

    /** optString renvoie "" ou "null" quand la valeur manque : on préfère un vrai null. */
    private fun JSONObject.optStringOrNull(key: String): String? =
        if (isNull(key)) null else optString(key).takeIf { it.isNotEmpty() }
}
