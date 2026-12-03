package com.svaug.meschaines

import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import org.xmlpull.v1.XmlPullParser
import org.xmlpull.v1.XmlPullParserFactory
import java.io.StringReader
import java.net.URLEncoder
import java.time.OffsetDateTime
import java.util.concurrent.TimeUnit

// ---------------------------------------------------------------------------------------------
// Tout ce qui parle à YouTube. On n'utilise PAS l'API officielle (il faudrait une clé et des quotas) :
//  - chaque chaîne publie un flux RSS public avec ses 15 dernières vidéos ;
//  - pour trouver l'identifiant d'une chaîne à partir d'un @pseudo ou d'un lien, on lit sa page web.
// Ces fonctions font des requêtes réseau : à appeler hors du fil principal (Dispatchers.IO).
// ---------------------------------------------------------------------------------------------
object YouTube {

    private val http = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build()

    // On se présente comme un navigateur d'ordinateur : YouTube renvoie alors la page complète.
    private const val UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"

    /** Télécharge une page ; renvoie null en cas d'erreur (pas de réseau, page introuvable…). */
    private fun get(url: String): String? = runCatching {
        val req = Request.Builder().url(url)
            .header("User-Agent", UA)
            .header("Accept-Language", "fr-FR,fr;q=0.9")
            // En Europe, YouTube affiche d'abord une page « Accepter les cookies ».
            // Ces cookies disent « déjà répondu », pour tomber directement sur la vraie page.
            .header("Cookie", "CONSENT=YES+1; SOCS=CAI")
            .build()
        http.newCall(req).execute().use { r -> if (r.isSuccessful) r.body?.string() else null }
    }.getOrNull()

    /** Résultat d'une recherche de chaîne. */
    data class Found(val id: String, val title: String, val avatar: String?)

    /**
     * Trouve la chaîne correspondant à ce que l'utilisateur a tapé ou partagé :
     * "@pseudo", lien de chaîne (/@pseudo, /channel/UC…, /c/…, /user/…) ou lien de vidéo
     * (youtu.be/…, watch?v=…, /shorts/…). Lance une exception avec un message en français si ça échoue.
     */
    fun resolve(input: String): Found {
        val text = input.trim()
        // Un partage depuis l'appli YouTube contient souvent « Titre de la vidéo https://youtu.be/… » :
        // on garde juste le lien s'il y en a un.
        val url = Regex("""https?://\S+""").find(text)?.value
            ?.replace("://m.youtube.com", "://www.youtube.com")
            ?.replace("://youtube.com", "://www.youtube.com")

        val pageUrl: String = when {
            url == null && text.matches(Regex("""@?[\w.\-]{3,}""")) ->
                "https://www.youtube.com/@" + text.removePrefix("@")       // un simple pseudo
            url == null -> throw Exception("Colle un @pseudo ou un lien YouTube.")
            Regex("""/channel/UC[\w-]{22}""").containsMatchIn(url) || "/@" in url || "/c/" in url || "/user/" in url ->
                url                                                          // lien de chaîne
            "youtu.be/" in url || "watch?" in url || "/shorts/" in url || "/live/" in url ->
                authorOfVideo(url)                                           // lien de vidéo → sa chaîne
            else -> throw Exception("Ce lien ne ressemble pas à une chaîne ou une vidéo YouTube.")
        }

        // L'identifiant est parfois directement dans le lien…
        var id = Regex("""/channel/(UC[\w-]{22})""").find(pageUrl)?.groupValues?.get(1)
        // … sinon on le cherche dans la page de la chaîne (on la lit de toute façon pour l'avatar).
        val html = get(pageUrl)
        if (id == null) {
            if (html == null) throw Exception("Chaîne introuvable. Vérifie le lien ou la connexion.")
            id = listOf(
                """<link rel="canonical" href="https://www\.youtube\.com/channel/(UC[\w-]{22})"""",
                """"externalId":"(UC[\w-]{22})"""",
                """<meta itemprop="identifier" content="(UC[\w-]{22})"""",
                """"channelId":"(UC[\w-]{22})"""",
            ).firstNotNullOfOrNull { Regex(it).find(html)?.groupValues?.get(1) }
                ?: throw Exception("Impossible de lire l'identifiant de cette chaîne.")
        }
        val avatar = html?.let { Regex("""<meta property="og:image" content="([^"]+)"""").find(it)?.groupValues?.get(1) }
        val pageTitle = html?.let { Regex("""<meta property="og:title" content="([^"]+)"""").find(it)?.groupValues?.get(1) }

        // Le nom le plus fiable est celui du flux RSS (et ça vérifie au passage que le flux marche).
        val title = get(FEED + "channel_id=$id")?.let { feedTitle(it) } ?: pageTitle?.let(::unescape) ?: "Chaîne"
        return Found(id, title, avatar)
    }

    /** Pour un lien de vidéo, oEmbed (service public de YouTube) donne l'adresse de sa chaîne. */
    private fun authorOfVideo(videoUrl: String): String {
        val json = get("https://www.youtube.com/oembed?format=json&url=" + URLEncoder.encode(videoUrl, "UTF-8"))
            ?: throw Exception("Vidéo introuvable (privée ou supprimée ?).")
        return JSONObject(json).optString("author_url").takeIf { it.isNotEmpty() }
            ?: throw Exception("Impossible de trouver la chaîne de cette vidéo.")
    }

    private const val FEED = "https://www.youtube.com/feeds/videos.xml?"

    /**
     * Les 15 dernières vidéos d'une chaîne, ou null si YouTube n'a pas répondu.
     * Astuce : la liste de lecture « UULF » + identifiant (sans le "UC" du début) contient
     * uniquement les vidéos classiques, sans les Shorts ni les directs. Si elle n'existe pas pour
     * cette chaîne, on se rabat sur le flux complet.
     */
    fun fetchVideos(channel: Channel, hideShorts: Boolean): List<Video>? {
        val urls = buildList {
            if (hideShorts) add(FEED + "playlist_id=UULF" + channel.id.substring(2))
            add(FEED + "channel_id=" + channel.id)
        }
        for (u in urls) {
            // Le flux RSS de YouTube échoue parfois au hasard : on retente une fois.
            val xml = get(u) ?: get(u) ?: continue
            return runCatching { parseFeed(xml, channel) }.getOrNull() ?: continue
        }
        return null
    }

    /** Lit le flux RSS (format Atom) : une balise <entry> par vidéo. */
    private fun parseFeed(xml: String, channel: Channel): List<Video> {
        // isNamespaceAware = false → les balises gardent leur préfixe : "yt:videoId", "media:statistics"…
        val p = XmlPullParserFactory.newInstance().apply { isNamespaceAware = false }.newPullParser()
        p.setInput(StringReader(xml))
        val out = mutableListOf<Video>()
        var inEntry = false
        var id = ""; var title = ""; var published = 0L; var views = 0L
        var event = p.eventType
        while (event != XmlPullParser.END_DOCUMENT) {
            if (event == XmlPullParser.START_TAG) {
                when (p.name) {
                    "entry" -> { inEntry = true; id = ""; title = ""; published = 0L; views = 0L }
                    "yt:videoId" -> if (inEntry) id = p.nextText()
                    "title" -> if (inEntry) title = p.nextText()
                    "published" -> if (inEntry) published = parseDate(p.nextText())
                    "media:statistics" -> if (inEntry) views = p.getAttributeValue(null, "views")?.toLongOrNull() ?: 0L
                }
            } else if (event == XmlPullParser.END_TAG && p.name == "entry") {
                if (id.isNotEmpty()) out += Video(id, channel.id, channel.title, title, published, views)
                inEntry = false
            }
            event = p.next()
        }
        return out
    }

    /** Le <title> du flux qui est avant la première vidéo = le nom de la chaîne. */
    private fun feedTitle(xml: String): String? = runCatching<String?> {
        val p = XmlPullParserFactory.newInstance().apply { isNamespaceAware = false }.newPullParser()
        p.setInput(StringReader(xml))
        var event = p.eventType
        while (event != XmlPullParser.END_DOCUMENT) {
            if (event == XmlPullParser.START_TAG) {
                if (p.name == "entry") return@runCatching null
                if (p.name == "title") return@runCatching p.nextText()
            }
            event = p.next()
        }
        null
    }.getOrNull()

    private fun parseDate(s: String): Long =
        runCatching { OffsetDateTime.parse(s.trim()).toInstant().toEpochMilli() }.getOrDefault(0L)

    /** Les pages web codent certains caractères (&amp; → &, &#39; → '…). */
    private fun unescape(s: String) = s.replace("&amp;", "&").replace("&#39;", "'")
        .replace("&quot;", "\"").replace("&lt;", "<").replace("&gt;", ">")
}
