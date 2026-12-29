#!/usr/bin/env bash
# Installs "Open in Avid" context menu integration on Linux:
#   - Standard freedesktop .desktop entry (Open With in Nautilus/Dolphin/Thunar/etc.)
#   - KDE Dolphin service menu (right-click -> Open in Avid)
#   - GNOME Nautilus script (right-click -> Scripts -> Open in Avid)
set -euo pipefail

EXEC_BIN="${1:-avid}"
MIME_TYPES="video/mp4;video/x-m4v;video/webm;video/quicktime;video/ogg;video/x-matroska;video/x-msvideo;video/x-ms-wmv;video/x-flv;video/mp2t;video/mpeg;"

APPS_DIR="$HOME/.local/share/applications"
mkdir -p "$APPS_DIR"
cat > "$APPS_DIR/avid.desktop" << EOF
[Desktop Entry]
Type=Application
Name=Avid
Comment=Open in Avid
Exec=${EXEC_BIN} %F
Icon=avid
Terminal=false
Categories=AudioVideo;Video;Player;
MimeType=${MIME_TYPES}
EOF

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true
fi

# KDE Dolphin Service Menu
KIO_DIR="$HOME/.local/share/kio/servicemenus"
mkdir -p "$KIO_DIR"
cat > "$KIO_DIR/open-in-avid.desktop" << EOF
[Desktop Entry]
Type=Service
ServiceTypes=KonqPopupMenu/Plugin
MimeType=${MIME_TYPES}
Actions=OpenInAvid

[Desktop Action OpenInAvid]
Name=Open in Avid
Icon=avid
Exec=${EXEC_BIN} %F
EOF
chmod +x "$KIO_DIR/open-in-avid.desktop"

# GNOME Nautilus Script
NAUTILUS_DIR="$HOME/.local/share/nautilus/scripts"
mkdir -p "$NAUTILUS_DIR"
cat > "$NAUTILUS_DIR/Open in Avid" << EOF
#!/usr/bin/env bash
exec "${EXEC_BIN}" "\$@"
EOF
chmod +x "$NAUTILUS_DIR/Open in Avid"

echo "Installed Linux context menu entries for Avid."
