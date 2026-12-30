package com.tanah.daily929.dev.links

import com.tanah.daily929.dev.content.repositoryFile
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element

/** Pins the production App Link declaration that delivers /929 web URLs into the shell activity. */
class AppLinkManifestTest {
    private val manifest = DocumentBuilderFactory.newInstance()
        .apply {
            isNamespaceAware = true
            isExpandEntityReferences = false
        }
        .newDocumentBuilder()
        .parse(repositoryFile("app-android/app/src/main/AndroidManifest.xml"))

    /** The shell declares one verified browsable HTTPS filter for both Hebrew IDN hosts and the /929 prefix. */
    @Test
    fun `main activity declares the production app link filter`() {
        val filter = checkNotNull(findAppLinkFilter()) {
            "MainActivity is missing the verified /929 App Link filter"
        }
        assertEquals("true", filter.attribute("autoVerify"))
        assertTrue("VIEW action missing", filter.childValues("action", "name").contains("android.intent.action.VIEW"))
        val categories = filter.childValues("category", "name")
        assertTrue("DEFAULT category missing", categories.contains("android.intent.category.DEFAULT"))
        assertTrue("BROWSABLE category missing", categories.contains("android.intent.category.BROWSABLE"))
        val data = filter.children("data")
        val schemes = data.map { it.attribute("scheme") }.filter(String::isNotEmpty).toSet()
        val hosts = data.map { it.attribute("host") }.filter(String::isNotEmpty).toSet()
        val pathPrefixes = data.map { it.attribute("pathPrefix") }.filter(String::isNotEmpty).toSet()
        assertEquals(setOf("https"), schemes)
        assertEquals(setOf("xn--febl3a.co.il", "xn--febl3a.com"), hosts)
        assertEquals(setOf("/929"), pathPrefixes)
    }

    private fun findAppLinkFilter(): Element? {
        val activities = manifest.getElementsByTagName("activity")
        val mainActivity = (0 until activities.length).asSequence()
            .mapNotNull { activities.item(it) as? Element }
            .firstOrNull { it.attribute("name") == ".MainActivity" }
        return mainActivity?.children("intent-filter")?.firstOrNull { filter ->
            filter.attribute("autoVerify") == "true" &&
                filter.children("data").any { it.attribute("pathPrefix") == "/929" }
        }
    }

    private fun Element.children(name: String): List<Element> {
        val children = mutableListOf<Element>()
        for (index in 0 until childNodes.length) {
            val child = childNodes.item(index) as? Element ?: continue
            if (child.tagName == name) children += child
        }
        return children
    }

    private fun Element.childValues(childName: String, attributeName: String): List<String> =
        children(childName).map { it.attribute(attributeName) }

    private fun Element.attribute(name: String): String =
        getAttributeNS("http://schemas.android.com/apk/res/android", name)
}
