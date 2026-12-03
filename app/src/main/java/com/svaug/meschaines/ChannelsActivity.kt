package com.svaug.meschaines

import android.os.Bundle
import android.view.LayoutInflater
import android.view.ViewGroup
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.isVisible
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import coil.load
import coil.transform.CircleCropTransformation
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.svaug.meschaines.databinding.ActivityChannelsBinding
import com.svaug.meschaines.databinding.ItemChannelBinding
import java.util.UUID

// ---------------------------------------------------------------------------------------------
// Gestion des chaînes : ajouter, changer de catégorie, supprimer ; et gestion des catégories
// (créer, renommer, changer l'ordre des onglets, supprimer).
// ---------------------------------------------------------------------------------------------
class ChannelsActivity : AppCompatActivity() {

    private lateinit var b: ActivityChannelsBinding
    private var channels = listOf<Channel>()
    private var categories = listOf<Category>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Store.init(this)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        b = ActivityChannelsBinding.inflate(layoutInflater)
        setContentView(b.root)
        applyInsets(b.root)

        b.list.layoutManager = LinearLayoutManager(this)
        b.list.adapter = adapter
        b.btnBack.setOnClickListener { finish() }
        b.btnAdd.setOnClickListener { addChannel(this) { reload() } }
        b.btnCategories.setOnClickListener { manageCategories() }
        reload()
    }

    /** Relit les données et réaffiche la liste, rangée par catégorie (dans l'ordre des onglets) puis par nom. */
    private fun reload() {
        categories = Store.categories()
        val order = categories.mapIndexed { i, c -> c.id to i }.toMap()
        channels = Store.channels().sortedWith(
            compareBy<Channel>({ order[it.categoryId] ?: Int.MAX_VALUE }, { it.title.lowercase() })
        )
        b.title.text = "Mes chaînes (${channels.size})"
        b.empty.isVisible = channels.isEmpty()
        adapter.notifyDataSetChanged()
    }

    private fun categoryName(id: String?) = categories.firstOrNull { it.id == id }?.name ?: "Sans catégorie"

    // ---------- Une chaîne ----------

    private fun channelMenu(c: Channel) {
        MaterialAlertDialogBuilder(this)
            .setTitle(c.title)
            .setItems(arrayOf("Changer de catégorie", "Ouvrir la chaîne dans Brave", "Supprimer")) { _, which ->
                when (which) {
                    0 -> pickCategory(this, "Ranger « ${c.title} » dans…") { catId ->
                        val all = Store.channels()
                        all.firstOrNull { it.id == c.id }?.categoryId = catId
                        Store.saveChannels(all)
                        reload()
                    }
                    1 -> Brave.open(this, "https://www.youtube.com/channel/${c.id}/videos")
                    2 -> MaterialAlertDialogBuilder(this)
                        .setMessage("Ne plus suivre « ${c.title} » ?")
                        .setPositiveButton("Supprimer") { _, _ ->
                            Store.saveChannels(Store.channels().filter { it.id != c.id })
                            // On retire aussi ses vidéos de la liste (mais pas de « Plus tard »)
                            Store.saveVideos(Store.videos().filter { it.channelId != c.id })
                            reload()
                        }
                        .setNegativeButton("Annuler", null)
                        .show()
                }
            }
            .show()
    }

    // ---------- Les catégories ----------

    private fun manageCategories() {
        val cats = Store.categories()
        val items = cats.map { it.name } + "＋ Nouvelle catégorie"
        MaterialAlertDialogBuilder(this)
            .setTitle("Catégories (onglets)")
            .setItems(items.toTypedArray()) { _, which ->
                if (which == cats.size) {
                    askText(this, "Nouvelle catégorie", "ex. Photo, Électronique, Enfants") { name ->
                        Store.saveCategories(cats + Category(UUID.randomUUID().toString(), name))
                        reload(); manageCategories()
                    }
                } else categoryMenu(cats, which)
            }
            .setPositiveButton("Fermer", null)
            .show()
    }

    private fun categoryMenu(cats: List<Category>, index: Int) {
        val cat = cats[index]
        MaterialAlertDialogBuilder(this)
            .setTitle(cat.name)
            .setItems(arrayOf("Renommer", "Déplacer vers la gauche", "Déplacer vers la droite", "Supprimer")) { _, which ->
                val list = cats.toMutableList()
                when (which) {
                    0 -> askText(this, "Renommer", "Nom de la catégorie", cat.name) { name ->
                        list[index] = cat.copy(name = name)
                        Store.saveCategories(list); reload(); manageCategories()
                    }
                    // L'ordre des catégories = l'ordre des onglets sur l'écran principal
                    1, 2 -> {
                        val target = if (which == 1) index - 1 else index + 1
                        if (target in list.indices) {
                            list.add(target, list.removeAt(index))
                            Store.saveCategories(list)
                        }
                        reload(); manageCategories()
                    }
                    3 -> MaterialAlertDialogBuilder(this)
                        .setMessage("Supprimer la catégorie « ${cat.name} » ?\nSes chaînes passeront dans « Sans catégorie ».")
                        .setPositiveButton("Supprimer") { _, _ ->
                            Store.saveCategories(list.filter { it.id != cat.id })
                            Store.saveChannels(Store.channels().onEach { if (it.categoryId == cat.id) it.categoryId = null })
                            reload(); manageCategories()
                        }
                        .setNegativeButton("Annuler", null)
                        .show()
                }
            }
            .show()
    }

    // ---------- Liste des chaînes ----------

    class VH(val b: ItemChannelBinding) : RecyclerView.ViewHolder(b.root)

    private val adapter = object : RecyclerView.Adapter<VH>() {
        override fun getItemCount() = channels.size

        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int) =
            VH(ItemChannelBinding.inflate(LayoutInflater.from(parent.context), parent, false))

        override fun onBindViewHolder(holder: VH, position: Int) {
            val c = channels[position]
            val h = holder.b
            h.name.text = c.title
            h.category.text = categoryName(c.categoryId)
            if (c.avatar != null) h.avatar.load(c.avatar) { transformations(CircleCropTransformation()) }
            else h.avatar.setImageDrawable(null)
            h.root.setOnClickListener { channelMenu(c) }
        }
    }
}
