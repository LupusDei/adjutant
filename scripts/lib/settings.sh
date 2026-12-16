# Reads settings from the environment or from $ENV_FILE. For other scripts, which include it.

setting() { # $1=name
  if [ -n "${!1:-}" ]; then
    echo "${!1}"
  else
    # Without a comment after it, and without quotes around it
    sed -n "s/^$1=//p" "$ENV_FILE" 2>/dev/null | tail -1 |
      sed -E "/^['\"]/!s/[[:space:]]+#.*\$//; s/^['\"](.*)['\"]\$/\1/" || true
  fi
}

# The address that the published pages keep, like https://shop.ngrok.app, if there is one.
ngrok_address() {
  setting NGROK_DOMAIN | sed -E '/^$/d; s|^(https?://)?|https://|; s|/+$||'
}
