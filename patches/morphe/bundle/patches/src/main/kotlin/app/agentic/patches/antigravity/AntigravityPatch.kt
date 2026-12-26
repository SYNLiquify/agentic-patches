package app.agentic.patches.antigravity

import app.agentic.patches.shared.Constants.COMPATIBILITY_ANTIGRAVITY
import app.agentic.patches.shared.Constants.COMPATIBILITY_ANTIGRAVITY_EXPERIMENTAL
import app.morphe.patcher.Fingerprint
import app.morphe.patcher.extensions.InstructionExtensions.addInstruction
import app.morphe.patcher.patch.patch
import app.morphe.patcher.patch.resourceFile
import app.morphe.patcher.patch.resourceXml
import app.morphe.patcher.patch.resourceXmlOrNull
import com.android.tools.smali.dexlib2.AccessFlags
import java.io.File

private const val NETWORK_SECURITY_CONFIG_ATTR = "android:networkSecurityConfig"
private const val EXTENSION_CLASS = "Lapp/agentic/extension/antigravity/AntigravityHook;"

/**
 * Strict variant (experimental): matches Application.onCreate()V inside the un-obfuscated
 * com.google.android.apps.antigravity package prefix.
 */
object AntigravityApplicationOnCreateFingerprint : Fingerprint(
    definingClass = "Lcom/google/android/apps/antigravity/",
    name = "onCreate",
    accessFlags = listOf(AccessFlags.PUBLIC),
    returnType = "V",
    parameters = listOf(),
)

/**
 * Obfuscation-resilient variant: matches onCreate()V on ANY direct android.app.Application
 * subclass regardless of R8/ProGuard class or package renaming (Fingerprint.kt:141 superclass).
 */
object AnyApplicationOnCreateFingerprint : Fingerprint(
    superclass = "Landroid/app/Application;",
    name = "onCreate",
    isStatic = false,
    returnType = "V",
    parameters = listOf(),
)

/**
 * App-agnostic resource + manifest patch: enables user CA trust and overrides certificate pinning
 * in AndroidManifest.xml + res/xml/network_security_config.xml so outbound HTTPS traffic from
 * com.google.android.apps.antigravity can be inspected via a local proxy.
 */
@Suppress("unused")
val antigravityOverrideCertPinningPatch = patch(
    name = "Override certificate pinning",
    description = "Overrides certificate pinning in AndroidManifest.xml and network_security_config.xml for proxy traffic inspection.",
    default = true,
) {
    compatibleWith(COMPATIBILITY_ANTIGRAVITY)

    execute {
        val resXmlDir = resourceFile("res/xml")
        var configFileName = "network_security_config.xml"

        resourceXml("AndroidManifest.xml").use { manifest ->
            val application = manifest.elements("application").first()
            val existing = application.attribute(NETWORK_SECURITY_CONFIG_ATTR)
            if (existing != null && existing.contains("/")) {
                configFileName = existing.substringAfter("/") + ".xml"
            } else {
                application.setAttribute(NETWORK_SECURITY_CONFIG_ATTR, "@xml/network_security_config")
            }
        }

        val existingConfig = resourceXmlOrNull("res/xml/$configFileName")
        if (existingConfig != null) {
            existingConfig.use { config ->
                arrayOf("base-config", "debug-overrides").forEach { tagName ->
                    val block = config.elements(tagName).firstOrNull()
                        ?: config.elements("network-security-config").first().appendChild(tagName)
                    // Intentionally force cleartextTrafficPermitted="true" on both newly created
                    // and pre-existing <base-config> elements so loopback cleartext works when
                    // routing traffic through a local intercepting proxy.
                    if (tagName == "base-config") {
                        block.setAttribute("cleartextTrafficPermitted", "true")
                    }

                    val anchors = block.children("trust-anchors").toList()
                    if (anchors.isEmpty()) {
                        block.appendChild("trust-anchors") {
                            appendChild("certificates") { setAttribute("src", "system") }
                            appendChild("certificates") {
                                setAttribute("src", "user")
                                setAttribute("overridePins", "true")
                            }
                        }
                    } else {
                        anchors.forEach { anchor ->
                            var injected = false
                            anchor.children("certificates").forEach { cert ->
                                if (cert.attribute("src") == "user") {
                                    cert.setAttribute("overridePins", "true")
                                    injected = true
                                }
                            }
                            if (!injected) {
                                anchor.appendChild("certificates") {
                                    setAttribute("src", "user")
                                    setAttribute("overridePins", "true")
                                }
                            }
                        }
                    }
                }
            }
        } else {
            resXmlDir.mkdirs()
            File(resXmlDir, configFileName).writeText(
                """<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="true">
        <trust-anchors>
            <certificates src="system" />
            <certificates src="user" overridePins="true" />
        </trust-anchors>
    </base-config>
    <debug-overrides>
        <trust-anchors>
            <certificates src="system" />
            <certificates src="user" overridePins="true" />
        </trust-anchors>
    </debug-overrides>
</network-security-config>
"""
            )
        }
    }
}

/**
 * Obfuscation-resilient bytecode + extension (.mpe) lifecycle probe patch: hooks onCreate()V on
 * any direct android.app.Application subclass to emit a verifiable logcat marker.
 */
@Suppress("unused")
val antigravityLifecycleHookPatch = patch(
    name = "Antigravity lifecycle probe hook",
    description = "Hooks Application.onCreate() on any android.app.Application subclass to emit a verifiable logcat marker proving extension DEX execution.",
    default = true,
) {
    compatibleWith(COMPATIBILITY_ANTIGRAVITY)

    extendWith("extensions/extension.mpe")

    execute {
        AnyApplicationOnCreateFingerprint.method.addInstruction(
            0,
            "invoke-static { p0 }, $EXTENSION_CLASS->onApplicationCreate(Landroid/app/Application;)V",
        )
    }
}

/**
 * Strict package-scoped variant (experimental, disabled by default): requires the Application
 * subclass to live under Lcom/google/android/apps/antigravity/.
 */
@Suppress("unused")
val antigravityLifecycleHookStrictPatch = patch(
    name = "Antigravity lifecycle probe hook (strict package)",
    description = "Experimental strict variant matching Application.onCreate() only under com.google.android.apps.antigravity.",
    default = false,
) {
    compatibleWith(COMPATIBILITY_ANTIGRAVITY_EXPERIMENTAL)

    extendWith("extensions/extension.mpe")

    execute {
        AntigravityApplicationOnCreateFingerprint.method.addInstruction(
            0,
            "invoke-static { p0 }, $EXTENSION_CLASS->onApplicationCreate(Landroid/app/Application;)V",
        )
    }
}
