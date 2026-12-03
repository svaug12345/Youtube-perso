package com.svaug.meschaines

import android.content.Intent
import android.os.Bundle
import android.view.LayoutInflater
import android.view.ViewGroup
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.widget.PopupMenu
import androidx.core.view.WindowCompat
import androidx.core.view.isVisible
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import coil.load
import coil.transform.CircleCropTransformation
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.tabs.TabLayout
import com.svaug.meschaines.databinding.ActivityMainBinding
import com.svaug.meschaines.databinding.ItemVideoBinding
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// ---------------------------------------------------------------------------------------------
// Écran principal : les dernières vidéos de toutes mes chaînes, triées de la plus récente à la
// plus ancienne, avec un onglet par catégorie. Toucher une vidéo l'ouvre dans Brave (sans pub).
// ---------------------------------------------------------------------------------------------
class MainActivity : AppCompatActivity() {

    private lateinit var b: ActivityMainBinding
    private val adapter = VideoAdapter()

    /** Catégories affichées en onglets (position 0 = « Tout », dernière position = « Plus tard »). */
    private var categories = listOf<Category>()

    /** Si non null : on n'affiche que les vidéos de cette chaîne (bandeau en haut pour l'enlever). */
    private var channelFilter: String? = null

    private var refreshing = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Store.init(this)
        // On dessine sous les barres système sur toutes les versions d'Android, puis applyInsets
        // ajoute la bonne marge : même rendu partout.
        WindowCompat.setDecorFitsSystemWindows(window, false)
        b = ActivityMainBinding.inflate(layoutInflater)
        setContentView(b.root)
        applyInsets(b.root)

        b.list.layoutManager = LinearLayoutManager(this)
        b.list.adapter = adapter

        // « Tirer vers le bas pour actualiser »
        b.swipe.setColorSchemeResources(R.color.accent)
        b.swipe.setProgressBackgroundColorSchemeResource(R.color.surface)
        // La liste est dans un FrameLayout (avec le message « vide ») : on indique nous-mêmes
        // au SwipeRefreshLayout si la liste peut encore remonter.
        b.swipe.setOnChildScrollUpCallback { _, _ -> b.list.canScrollVertically(-1) }
        b.swipe.setOnRefreshListener { refresh() }

        b.tabs.addOnTabSelectedListener(object : TabLayout.OnTabSelectedListener {
            override fun onTabSelected(tab: TabLayout.Tab) { show(); b.list.scrollToPosition(0) }
            override fun onTabUnselected(tab: TabLayout.Tab) {}
            override fun onTabReselected(tab: TabLayout.Tab) { b.list.smoothScrollToPosition(0) }
        })

        b.btnAdd.setOnClickListener { addChannel(this) { buildTabs(); refresh() } }
        b.btnMore.setOnClickListener { showMenu() }
        b.filterClose.setOnClickListener { channelFilter = null; show() }

        buildTabs()
        show()
        // Ouverte via « Partager » depuis YouTube ? (seulement au vrai lancement, pas après une rotation)
        if (savedInstanceState == null) handleShare(intent)
    }

    /** L'appli était déjà ouverte et on lui partage un lien (launchMode="singleTask"). */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleShare(intent)
    }

    override fun onResume() {
        super.onResume()
        // On revient peut-être de l'écran des chaînes (catégories modifiées) ou de Brave (vidéo vue)
        buildTabs()
        show()
        // Actualisation automatique si la dernière date de plus de 30 minutes
        if (System.currentTimeMillis() - Store.lastRefresh > 30 * 60_000) refresh()
    }

    private fun handleShare(intent: Intent?) {
        if (intent?.action != Intent.ACTION_SEND) return
        val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return
        intent.action = null   // pour ne pas l'ajouter deux fois
        addChannel(this, text) { buildTabs(); refresh() }
    }

    // ---------- Onglets ----------

    /** (Re)crée les onglets si les catégories ont changé, en gardant l'onglet sélectionné. */
    private fun buildTabs() {
        val cats = Store.categories()
        if (cats == categories && b.tabs.tabCount > 0) return
        val selectedName = b.tabs.getTabAt(b.tabs.selectedTabPosition)?.text?.toString()
        categories = cats
        b.tabs.removeAllTabs()
        b.tabs.addTab(b.tabs.newTab().setText("Tout"), false)
        cats.forEach { b.tabs.addTab(b.tabs.newTab().setText(it.name), false) }
        b.tabs.addTab(b.tabs.newTab().setText("Plus tard"), false)
        val index = (0 until b.tabs.tabCount).firstOrNull { b.tabs.getTabAt(it)?.text?.toString() == selectedName } ?: 0
        b.tabs.getTabAt(index)?.select()
    }

    private val laterPosition get() = categories.size + 1

    // ---------- Affichage de la liste ----------

    private fun show() {
        val pos = b.tabs.selectedTabPosition.coerceAtLeast(0)
        val isLater = pos == laterPosition
        val channels = Store.channels()
        val watched = Store.watched()
        val later = Store.later()

        var list: List<Video> = if (isLater) later else {
            // Chaînes de l'onglet : toutes pour « Tout », sinon celles de la catégorie
            val ids = channels.filter { pos == 0 || it.categoryId == categories.getOrNull(pos - 1)?.id }
                .map { it.id }.toSet()
            Store.videos().filter { it.channelId in ids }
        }
        channelFilter?.let { id -> list = list.filter { it.channelId == id } }
        if (Store.hideWatched && !isLater) list = list.filter { it.id !in watched }

        // Bandeau « Chaîne : … » quand on filtre sur une chaîne
        b.filterBar.isVisible = channelFilter != null
        b.filterText.text = "Chaîne : " + (channels.firstOrNull { it.id == channelFilter }?.title ?: "")

        adapter.submit(list, watched, later.map { it.id }.toSet(), channels.associate { it.id to it.avatar })

        b.empty.isVisible = list.isEmpty()
        b.empty.text = when {
            channels.isEmpty() && !isLater ->
                "Aucune chaîne pour l'instant.\n\nTouche + pour en ajouter une, ou partage une vidéo depuis YouTube vers « Mes Chaînes »."
            isLater -> "Rien à regarder plus tard.\n\nAppui long sur une vidéo pour la mettre ici."
            else -> "Aucune vidéo ici.\n\nTire vers le bas pour actualiser."
        }
    }

    // ---------- Actualisation ----------

    /** Télécharge le flux de chaque chaîne (toutes en même temps) puis met la liste à jour. */
    private fun refresh() {
        if (refreshing) return
        val channels = Store.channels()
        if (channels.isEmpty()) { b.swipe.isRefreshing = false; show(); return }
        refreshing = true
        b.swipe.isRefreshing = true
        val hideShorts = Store.hideShorts
        lifecycleScope.launch {
            // async = une requête par chaîne, lancées en parallèle ; awaitAll attend qu'elles aient toutes fini
            val results = withContext(Dispatchers.IO) {
                channels.map { c -> async { c to YouTube.fetchVideos(c, hideShorts) } }.awaitAll()
            }
            // Si une chaîne n'a pas répondu, on garde ses anciennes vidéos plutôt que de les perdre
            val old = Store.videos().groupBy { it.channelId }
            val all = results.flatMap { (c, videos) -> videos ?: old[c.id].orEmpty() }
                .distinctBy { it.id }
                .sortedByDescending { it.published }
            Store.saveVideos(all)
            Store.lastRefresh = System.currentTimeMillis()
            refreshing = false
            b.swipe.isRefreshing = false
            show()
            val failed = results.count { it.second == null }
            if (failed > 0) toast(this@MainActivity, "$failed chaîne(s) n'ont pas répondu, réessaie plus tard")
        }
    }

    // ---------- Actions sur une vidéo ----------

    private fun openVideo(v: Video) {
        Store.saveWatched(Store.watched().apply { add(v.id) })
        Brave.open(this, v.url)
    }

    /** Appui long : plus tard, vu / non vu, filtrer sur la chaîne, ouvrir la chaîne, partager. */
    private fun videoMenu(v: Video) {
        val later = Store.later()
        val isLater = later.any { it.id == v.id }
        val watched = Store.watched()
        val isWatched = v.id in watched
        // Chaque action = (texte du menu, ce qu'il faut faire)
        val actions: List<Pair<String, () -> Unit>> = listOf(
            (if (isLater) "Retirer de « Plus tard »" else "À regarder plus tard") to {
                if (isLater) later.removeAll { it.id == v.id } else later.add(0, v)
                Store.saveLater(later)
            },
            (if (isWatched) "Marquer comme non vue" else "Marquer comme vue") to {
                if (isWatched) watched.remove(v.id) else watched.add(v.id)
                Store.saveWatched(watched)
            },
            "Toutes les vidéos de ${v.channelTitle}" to {
                channelFilter = v.channelId
                b.tabs.getTabAt(0)?.select()   // on repasse sur « Tout » pour voir toute la chaîne
            },
            "Ouvrir la chaîne dans Brave" to {
                Brave.open(this, "https://www.youtube.com/channel/${v.channelId}/videos")
            },
            "Partager" to {
                startActivity(Intent.createChooser(
                    Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "${v.title}\n${v.url}"),
                    "Partager la vidéo"))
            },
        )
        MaterialAlertDialogBuilder(this)
            .setTitle(v.title)
            .setItems(actions.map { it.first }.toTypedArray()) { _, which ->
                actions[which].second()
                show()
            }
            .show()
    }

    // ---------- Menu ⋮ ----------

    private fun showMenu() {
        val pm = PopupMenu(this, b.btnMore)
        pm.menu.add(0, 1, 0, "Masquer les vidéos vues").apply { isCheckable = true; isChecked = Store.hideWatched }
        pm.menu.add(0, 2, 1, "Masquer les Shorts").apply { isCheckable = true; isChecked = Store.hideShorts }
        pm.menu.add(0, 3, 2, "Tout marquer comme vu")
        pm.menu.add(0, 4, 3, "Gérer les chaînes")
        pm.menu.add(0, 5, 4, "À propos")
        pm.setOnMenuItemClickListener { item ->
            when (item.itemId) {
                1 -> { Store.hideWatched = !Store.hideWatched; show() }
                2 -> {
                    Store.hideShorts = !Store.hideShorts
                    toast(this, if (Store.hideShorts) "Shorts masqués" else "Shorts affichés")
                    refresh()   // il faut retélécharger : ce n'est pas le même flux
                }
                3 -> { Store.saveWatched(Store.watched().apply { addAll(adapter.items.map { it.id }) }); show() }
                4 -> startActivity(Intent(this, ChannelsActivity::class.java))
                5 -> MaterialAlertDialogBuilder(this)
                    .setTitle("Mes Chaînes v${BuildConfig.VERSION_NAME}")
                    .setMessage(
                        "Les dernières vidéos de tes chaînes, sans algorithme ni recommandations.\n\n" +
                        "• Les vidéos s'ouvrent dans Brave, qui bloque les pubs.\n" +
                        "• Pour ajouter une chaîne : bouton +, ou « Partager » une vidéo depuis YouTube vers Mes Chaînes.\n" +
                        "• Appui long sur une vidéo : plus tard, vue / non vue, toute la chaîne."
                    )
                    .setPositiveButton("OK", null)
                    .show()
            }
            true
        }
        pm.show()
    }

    // ---------- Liste des vidéos ----------

    class VH(val b: ItemVideoBinding) : RecyclerView.ViewHolder(b.root)

    inner class VideoAdapter : RecyclerView.Adapter<VH>() {
        var items = listOf<Video>()
            private set
        private var watched = setOf<String>()
        private var later = setOf<String>()
        private var avatars = mapOf<String, String?>()

        fun submit(items: List<Video>, watched: Set<String>, later: Set<String>, avatars: Map<String, String?>) {
            this.items = items; this.watched = watched; this.later = later; this.avatars = avatars
            notifyDataSetChanged()
        }

        override fun getItemCount() = items.size

        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int) =
            VH(ItemVideoBinding.inflate(LayoutInflater.from(parent.context), parent, false))

        override fun onBindViewHolder(holder: VH, position: Int) {
            val v = items[position]
            val h = holder.b
            h.thumb.load(v.thumbnail) { crossfade(true) }
            val avatar = avatars[v.channelId]
            if (avatar != null) h.avatar.load(avatar) { transformations(CircleCropTransformation()) }
            else h.avatar.setImageDrawable(null)
            h.title.text = v.title
            h.info.text = listOf(v.channelTitle, ago(v.published), viewsText(v.views))
                .filter { it.isNotEmpty() }.joinToString(" · ")

            // Vidéo déjà vue : un peu effacée, avec un badge « VU »
            val seen = v.id in watched
            h.root.alpha = if (seen) 0.5f else 1f
            h.badge.isVisible = seen || v.id in later
            h.badge.text = if (seen) "VU" else "PLUS TARD"

            h.root.setOnClickListener { openVideo(v) }
            h.root.setOnLongClickListener { videoMenu(v); true }
        }
    }
}
