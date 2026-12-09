#!/usr/bin/env bash
# Vercel "Ignored Build Step": exit 0 = saltar el build, exit 1 = construir.
#
# Se salta el build SOLO si todos los cambios desde el último deploy exitoso
# de esta rama están en carpetas que la web no usa (docs, migraciones,
# app Android, extensión de Chrome, tests, .md, .zip). Ante cualquier duda
# (rama nueva, commit anterior no disponible) se construye.

BASE="${VERCEL_GIT_PREVIOUS_SHA:-}"

if [ -z "$BASE" ] || ! git cat-file -e "${BASE}^{commit}" 2>/dev/null; then
  echo "Sin deploy anterior comparable: se construye."
  exit 1
fi

if git diff --quiet "$BASE" HEAD -- . \
  ':(exclude)docs' \
  ':(exclude)android' \
  ':(exclude)extensions' \
  ':(exclude)supabase' \
  ':(exclude)tests' \
  ':(exclude)*.md' \
  ':(exclude)*.zip'; then
  echo "Solo cambiaron archivos que no afectan la web: se salta el build."
  exit 0
fi

echo "Hay cambios en la web: se construye."
exit 1
