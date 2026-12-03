package com.svaug.meschaines

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.AttributeSet
import android.view.View
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.widget.AppCompatImageView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.lifecycleScope
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.UUID

// ---------------------------------------------------------------------------------------------
// Petits outils partagés par les deux écrans : miniature 16:9, ouverture dans Brave,
// textes « il y a 3 j », boîtes de dialogue (saisie, choix de catégorie, ajout de chaîne).
// ---------------------------------------------------------------------------------------------

/** ImageView qui garde toujours le format 16:9 des vidéos, quelle que soit la largeur de l'écran. */
class Thumb(context: Context, attrs: AttributeSet?) : AppCompatImageView(context, attrs) {
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val w = View.MeasureSpec.getSize(widthMeasureSpec)
        setMeasuredDimension(w, w * 9 / 16)
    }
}

/**
 * Android 15+ dessine l'appli sous la barre d'état et la barre de navigation :
 * on ajoute une marge intérieure de la taille de ces barres pour que rien ne soit caché.
 */
fun applyInsets(root: View) {
    ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
        val s = insets.getInsets(WindowInsetsCompat.Type.systemBars())
        v.setPadding(s.left, s.top, s.right, s.bottom)
        insets
    }
}

object Brave {
    private const val PACKAGE = "com.brave.browser"

    /**
     * Ouvre un lien dans Brave (qui bloque les pubs YouTube).
     * Si Brave n'est pas installé, propose de l'installer.
     */
    fun open(activity: AppCompatActivity, url: String) {
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).setPackage(PACKAGE)
        try {
            activity.startActivity(intent)
        } catch (e: ActivityNotFoundException) {
            MaterialAlertDialogBuilder(activity)
                .setTitle("Brave n'est pas installé")
                .setMessage("Mes Chaînes ouvre les vidéos dans Brave, qui bloque les pubs. L'installer maintenant ?")
                .setPositiveButton("Installer") { _, _ ->
                    runCatching {
                        activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$PACKAGE")))
                    }
                }
                .setNeutralButton("Ouvrir quand même") { _, _ ->
                    // Sans Brave : navigateur par défaut ou appli YouTube (avec pubs)
                    runCatching { activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
                }
                .setNegativeButton("Annuler", null)
                .show()
        }
    }
}

// ---------- Mise en forme ----------

/** "il y a 5 min", "il y a 3 j", "il y a 2 mois"… */
fun ago(time: Long): String {
    if (time <= 0) return ""
    val min = (System.currentTimeMillis() - time) / 60_000
    return when {
        min < 1 -> "à l'instant"
        min < 60 -> "il y a $min min"
        min < 60 * 24 -> "il y a ${min / 60} h"
        min < 60 * 24 * 7 -> "il y a ${min / (60 * 24)} j"
        min < 60 * 24 * 30 -> "il y a ${min / (60 * 24 * 7)} sem."
        min < 60 * 24 * 365 -> "il y a ${min / (60 * 24 * 30)} mois"
        else -> (min / (60 * 24 * 365)).let { "il y a $it an" + if (it > 1) "s" else "" }
    }
}

/** 950 → "950 vues", 12 300 → "12 k vues", 3 400 000 → "3,4 M vues". */
fun viewsText(n: Long): String = when {
    n <= 0 -> ""
    n < 1_000 -> "$n vues"
    n < 1_000_000 -> "${n / 1_000} k vues"
    else -> String.format(java.util.Locale.FRANCE, "%.1f M vues", n / 1_000_000.0).replace(",0 ", " ")
}

fun toast(context: Context, text: String) = Toast.makeText(context, text, Toast.LENGTH_SHORT).show()

// ---------- Boîtes de dialogue ----------

/** Demande un texte (nom de catégorie, lien de chaîne…). [onOk] reçoit le texte sans espaces autour. */
fun askText(activity: AppCompatActivity, title: String, hint: String, initial: String = "", onOk: (String) -> Unit) {
    val input = EditText(activity).apply {
        setText(initial)
        this.hint = hint
        setSingleLine()
        setSelection(text.length)
    }
    // Un cadre autour du champ pour lui donner des marges à gauche et à droite
    val box = FrameLayout(activity).apply {
        val m = (20 * resources.displayMetrics.density).toInt()
        setPadding(m, m / 2, m, 0)
        addView(input)
    }
    MaterialAlertDialogBuilder(activity)
        .setTitle(title)
        .setView(box)
        .setPositiveButton("OK") { _, _ ->
            val t = input.text.toString().trim()
            if (t.isNotEmpty()) onOk(t)
        }
        .setNegativeButton("Annuler", null)
        .show()
    input.requestFocus()
}

/**
 * Choix d'une catégorie (ou création d'une nouvelle).
 * [onPicked] reçoit l'identifiant de la catégorie, ou null pour « Sans catégorie ».
 */
fun pickCategory(activity: AppCompatActivity, title: String, onPicked: (String?) -> Unit) {
    val cats = Store.categories()
    val items = listOf("Sans catégorie") + cats.map { it.name } + listOf("＋ Nouvelle catégorie…")
    MaterialAlertDialogBuilder(activity)
        .setTitle(title)
        .setItems(items.toTypedArray()) { _, which ->
            when (which) {
                0 -> onPicked(null)
                items.lastIndex -> askText(activity, "Nouvelle catégorie", "ex. Photo, Électronique, Enfants") { name ->
                    val cat = Category(UUID.randomUUID().toString(), name)
                    Store.saveCategories(cats + cat)
                    onPicked(cat.id)
                }
                else -> onPicked(cats[which - 1].id)
            }
        }
        .show()
}

/**
 * Ajout d'une chaîne. Sans [link] : on demande d'abord un @pseudo ou un lien.
 * Ensuite : recherche de la chaîne sur YouTube, choix de la catégorie, enregistrement, puis [done].
 */
fun addChannel(activity: AppCompatActivity, link: String? = null, done: () -> Unit) {
    if (link == null) {
        askText(activity, "Ajouter une chaîne", "@pseudo ou lien YouTube") { addChannel(activity, it, done) }
        return
    }
    toast(activity, "Recherche de la chaîne…")
    activity.lifecycleScope.launch {
        // La recherche passe par Internet : on la fait sur un fil « IO » pour ne pas figer l'écran
        val result = withContext(Dispatchers.IO) { runCatching { YouTube.resolve(link) } }
        val found = result.getOrElse {
            MaterialAlertDialogBuilder(activity)
                .setTitle("Chaîne non trouvée")
                .setMessage(it.message ?: "Erreur inconnue")
                .setPositiveButton("OK", null)
                .show()
            return@launch
        }
        val channels = Store.channels()
        if (channels.any { it.id == found.id }) {
            toast(activity, "« ${found.title} » est déjà dans tes chaînes")
            return@launch
        }
        pickCategory(activity, "Ranger « ${found.title} » dans…") { catId ->
            channels += Channel(found.id, found.title, catId, found.avatar)
            Store.saveChannels(channels)
            toast(activity, "« ${found.title} » ajoutée")
            done()
        }
    }
}
