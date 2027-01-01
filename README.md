# Kassim PWA — `Kassim-Spec v1.0`

Generador determinístico de contraseñas **100% *client-side*, *Zero-Backend* y *Offline-First*** basado en patrón gráfico cromático $3\times 3$, submatriz pitagórica y ritmo temporal.

Nacido de la tesis de Maestría en Seguridad Informática (UAJMS, 2026) por **Vigmar José Carlo Morales**.

---

## Garantías de Seguridad

- **Cero persistencia de secretos:** Ningún patrón, ritmo, clave derivada (`DK`) ni contraseña se almacena en disco, `localStorage` ni servidores externos.
- **Aislamiento de red verificable:** La cabecera `Content-Security-Policy` aplica `connect-src 'none'`, bloqueando toda petición saliente desde el navegador.
- **Criptografía auditable (`Kassim-Spec v1.0`):**
  - `PBKDF2-HMAC-SHA256` vía Web Crypto API nativa (`600,000` iteraciones por defecto, estándar OWASP, o `100,000` en modo rápido).
  - Expansión de flujo con `HMAC-SHA256` en modo contador (sin repetición de bloques en contraseñas de 64 caracteres).
  - **Muestreo por rechazo** (*rejection sampling*) + permutación **Fisher-Yates** para eliminar sesgo modular y posiciones predecibles.
  - **Visual Fingerprint** de 4 dígitos hexadecimales (`SHA-256(DK)`) y autolimpieza del portapapeles/memoria.
- **Cero dependencias externas:** `< 50 KB` totales, sin CDNs, sin analíticas, sin `node_modules`.

---

## Estructura del Repositorio

```text
kassim_pwa/
├── spec/
│   ├── KASSIM_SPEC_V1.md        # Especificación criptográfica normativa congelada
│   └── test_vectors.json        # Vectores de prueba oficiales
├── cli/
│   └── kassim_cli.py            # Implementación de referencia en Python (stdlib)
├── pwa/
│   ├── public/                  # HTML, CSS, manifest.json, Service Worker (sw.js), icon.svg
│   └── src/                     # Código fuente TypeScript (crypto, matrix, storage, app)
├── scripts/
│   └── build.mjs                # Compilador sin dependencias (Node 22+)
├── tests/
│   └── verify_vectors.ts        # Verificación de paridad bit a bit TS vs Python
└── .github/workflows/
    └── deploy.yml               # CI/CD automático hacia GitHub Pages ($0/mes)
```

---

## Uso y Verificación Local

Requisitos: **Node.js 22.13+** y **Python 3.10+**.

```bash
# 1. Compilar la PWA en dist/
npm run build

# 2. Verificar paridad criptográfica (Python CLI + TypeScript Web Crypto)
npm test

# 3. Probar la PWA localmente
python3 -m http.server 8080 --directory dist
# Abrir http://localhost:8080
```

### Uso de la CLI independiente (`kassim_cli.py`)

Permite regenerar cualquier contraseña sin depender de la PWA:

```bash
python3 cli/kassim_cli.py \
  --pattern 1,5,9,6 \
  --rhythm N \
  --service github \
  --account vigmar@example.com \
  --version 1 \
  --profile safe_16
```

---

## Despliegue en GitHub Pages (\$0/mes)

1. Crea un repositorio público en GitHub (ej. `kassim-pwa`) y sube esta rama `main`.
2. En **Settings → Pages → Build and deployment**, selecciona **GitHub Actions**.
3. Cada `push` a `main` ejecutará automáticamente `npm test`, `npm run build` y publicará `dist/`.

---

## Licencia

[MIT](LICENSE)

