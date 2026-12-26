package app.agentic.patches.shared

import app.morphe.patcher.patch.ApkFileType
import app.morphe.patcher.patch.AppTarget
import app.morphe.patcher.patch.Compatibility

object Constants {
    val COMPATIBILITY_ANTIGRAVITY = Compatibility(
        name = "Google Antigravity",
        packageName = "com.google.android.apps.antigravity",
        apkFileType = ApkFileType.XAPK,
        appIconColor = 0x1A73E8,
        targets = listOf(
            AppTarget(
                version = null,
                isExperimental = true,
            ),
            AppTarget(
                version = "2026.11.03.1014295909",
            ),
        ),
    )

    val COMPATIBILITY_ANTIGRAVITY_EXPERIMENTAL = Compatibility(
        name = "Google Antigravity",
        packageName = "com.google.android.apps.antigravity",
        apkFileType = ApkFileType.XAPK,
        appIconColor = 0x1A73E8,
        targets = listOf(
            AppTarget(
                version = null,
                isExperimental = true,
            ),
        ),
    )
}
