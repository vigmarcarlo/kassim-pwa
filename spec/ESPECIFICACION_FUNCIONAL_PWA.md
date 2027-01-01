# Especificación Funcional — Kassim PWA (Zero-Backend)

**Versión:** 1.2 (*Simple como Google Authenticator*)  
**Producto:** Kassim — Gestor Determinístico de Contraseñas *Zero-Backend* y *Offline-First*  
**Base criptográfica:** [Kassim-Spec v1.0](./KASSIM_SPEC_V1.md)  
**Fecha:** Enero 2027

---

## 1. Filosofía de Producto

Kassim existe para ofrecer **facilidad diaria sin esfuerzo mental** en cualquier dispositivo, combinando seguridad criptográfica sólida con la simplicidad operativa de **Google Authenticator**:

1. **Abres → 1 trazo con ritmo → lista limpia → 1 toque → contraseña copiada.**
2. **El Ritmo Temporal es un factor obligatorio e innegociable** (`R < 3 s`, `N: 3–6 s`, `L > 6 s`): forma parte esencial de la identidad gestual y de la defensa frente a observación lateral (*shoulder surfing*).
3. **Cero decisiones técnicas en el uso diario:** Todos los parámetros seguros vienen configurados por defecto (`PBKDF2-600k`, `Reforzada 16`, `v1`) y la app incluye un conjunto de **cuentas por defecto** listas desde el primer minuto.
4. **Multidispositivo sin servidor:** La portabilidad entre móvil y escritorio se realiza mediante **Exportación e Importación JSON** de metadatos públicos en 1 clic (nunca contiene patrones ni contraseñas).
5. **Cero Persistencia de Secretos y Cero Red:** `CSP: connect-src 'none'`, Service Worker *Cache-First* y purga automática de RAM y portapapeles.

---

## 2. Flujo General de Pantallas

```mermaid
flowchart TD
    START["Inicio de Kassim PWA"] --> CHECK{"¿Instalación configurada?"}
    CHECK -- "No (Primer uso)" --> REG["1. Registro de Patrón + Ritmo<br/>(Práctica opcional + Confirmación x2)"]
    CHECK -- "Sí" --> UNLOCK["2. Desbloqueo (1 trazo)<br/>(Matriz 3x3 + Acceso Rápido)"]

    REG -- "Confirmado" --> VAULT["3. Bóveda (Estilo Authenticator)<br/>Buscador + Lista compacta + Botón +"]
    UNLOCK -- "Válido" --> VAULT
    UNLOCK -- "Uso puntual" --> QUICK["6. Derivación Rápida (Sin guardar)"]
    UNLOCK -- "Olvidé mi patrón" --> RESET["7. Restablecer ('ELIMINAR')"]

    VAULT -- "1 toque en cuenta" --> COPY["Copia directa + Barra inferior<br/>(Ver / Autolimpieza 45s)"]
    VAULT -- "Botón + o Editar" --> FORM["4. Modal Cuenta (2 campos + Opciones)"]
    VAULT -- "Menú Rotar" --> ROTATE["5. Asistente de Rotación (v1 -> v2)"]
    VAULT -- "Ajustes" --> SETTINGS["8. Ajustes y Respaldo JSON"]
    VAULT -- "Bloquear / Timeout" --> UNLOCK
    SETTINGS --> RESET
```

---

## 3. Detalle Funcional de Vistas

### 3.1. Registro Inicial (Primer Uso)
* **Confirmación ×2 obligatoria:** El usuario traza su patrón maestro dos veces. Ambas repeticiones deben coincidir en **secuencia de nodos y bucket de ritmo (`R`/`N`/`L`)**.
* **Modo Práctica de Ritmo (opcional):** Botón *"Practicar ritmo"* que muestra un indicador temporal discreto (`< 3s` / `3–6s` / `> 6s`) antes de registrar.
* **Identicon Visual del Patrón:** Al completar el registro, se muestra un código visual constante de 4 hex + color derivado del verificador para que el usuario reconozca su patrón en futuros accesos.
* **Cuentas por defecto precargadas:** Se inicializan automáticamente cuentas habituales (`github`, `google`, `banca-digital`, `redes-sociales`) editables o eliminables, más la opción de **Importar respaldo JSON** directamente desde el registro.

### 3.2. Desbloqueo Diario
* Pantalla limpia centrada únicamente en la **Matriz Cromática $3\times 3$** (sin correo ni formularios).
* **Camuflaje cromático:** Al tocar el primer nodo, los 9 nodos adoptan el color inicial.
* **Guía discreta de ritmo:** Micro-vibración háptica (móvil) y pulso sutil en el borde a los `3 s` y `6 s`.
* **Aviso neutro de zona frontera:** Si falla y la duración cayó en `2.7–3.3 s` o `5.7–6.3 s`, muestra *"Trazo muy cerca del cambio de ritmo. Inténtalo de nuevo con calma"* (sin revelar si debe ir más rápido o más lento, evitando el oráculo de ritmo).
* **Teclado en escritorio:** Teclas `1–9` + `Enter` + `Esc` (con opción de mapa estándar o estilo Numpad en Ajustes).

### 3.3. Bóveda Principal (Estilo Google Authenticator)
* **Encabezado minimalista:** Logo **KASSIM**, insignia del Identicon + contador de sesión (ej. `01:58`), botón `Ajustes` (con punto indicador si hay cambios sin respaldar) y botón `Bloquear`.
* **Buscador fijo arriba** para filtrar al instante por nombre de servicio o usuario.
* **Lista compacta de cuentas:** Cada fila muestra avatar con inicial, **nombre del servicio**, **usuario/email** (si existe) y etiqueta discreta `v1` si la versión $> 1$ o perfil distinto al estándar.
  - **1 toque en la fila:** Deriva desde la sesión efímera en RAM, copia al portapapeles de inmediato y despliega una **barra inferior** (`Copiada · Mostrar · Copiar usuario · 45s · ×`).
  - **Menú `⋮` por fila:** `Ver clave`, `Rotar clave (v1 → v2)`, `Editar`, `Eliminar` (con opción `Deshacer` durante 5 s).
* **Botón flotante `+`:** Abre el modal simplificado de cuenta.

### 3.4. Modal Crear / Editar Cuenta (2 Campos + Opciones)
* **Campos visibles por defecto:**
  1. **Servicio*** (ej. `netflix`, `gmail`).
  2. **Usuario / Email** (opcional).
* **Acordeón colapsado `"Opciones de cuenta"`:**
  - Perfil (`Reforzada 16` por defecto, `Avanzada 32`, `Blindada 64`, `Alfanumérica 12`, `Legacy 8`).
  - Versión (`1` por defecto).
* **Regla de integridad:** Cada cuenta tiene un `id` (UUID v4). Editar actualiza solo ese `id`; crear siempre genera un `id` nuevo.

### 3.5. Asistente de Rotación (`v1 → v2`)
* Permite cambiar la contraseña en un sitio web sin ir y volver manualmente:
  1. `Copiar actual (v1)`
  2. `Copiar nueva (v2)`
  3. `Confirmar rotación a v2` (incrementa y guarda la versión en el catálogo).

### 3.6. Derivación Rápida (*Stateless*)
* Accesible desde la pantalla de desbloqueo para obtener una contraseña puntual en un dispositivo ajeno sin guardar nada en el navegador.

### 3.7. Ajustes, Respaldo JSON y Restablecimiento
* **Multidispositivo (Importar / Exportar JSON):**
  - `Exportar metadatos (.json)` en 1 clic (solo `settings` y `accounts`, nunca el `verifier` ni secretos). Reinicia el contador de cambios sin respaldar.
  - `Importar metadatos (.json)` fusionando cuentas por `id` o `nombre+cuenta` sin borrar las existentes.
* **Preferencias:** Tema (`Oscuro` / `Claro`), teclado (`Estándar` / `Numpad`), KDF (`PBKDF2 600k` / `100k`), tiempo de sesión (`1 / 2 / 5 min`) y limpieza de portapapeles (`30 / 45 / 60 s`).
* **Restablecimiento de emergencia:** Ofrece exportar JSON antes de borrar y exige escribir **`ELIMINAR`**.

---

## 4. Seguridad de Sesión en RAM

- El patrón + ritmo capturado al desbloquear vive únicamente en un `Uint8Array` privado en RAM durante la sesión activa (nunca en `localStorage`, `sessionStorage` ni DOM) y se sobrescribe con ceros (`fill(0)`) al bloquear, al vencer el timeout de inactividad (defecto `2 min`), o tras una gracia de `30 s` en segundo plano (`visibilitychange`) para no interrumpir el copiado/pegado en móvil.
- El verificador local se calcula con `PBKDF2-HMAC-SHA256` (`600,000` iteraciones + `salt` aleatorio de 16 bytes por instalación). **No se almacena ningún hash del trazo sin ritmo.**
