# Kassim-Spec v1.0 — Especificación Criptográfica Normativa

**Estado:** Congelada (`v1.0.0`)  
**Autor:** Vigmar José Carlo Morales  
**Licencia:** MIT

Esta especificación define de forma exacta y determinística el protocolo de derivación de credenciales de **Kassim**. Cualquier implementación conforme (PWA en navegador, CLI en Python, aplicación móvil u otra) **debe** producir salidas bit a bit idénticas para los mismos vectores de entrada (`spec/test_vectors.json`).

---

## 1. Principios de Diseño

1. **Cero Persistencia de Secretos:** El patrón, el ritmo, la clave derivada (`DK`) y la contraseña final nunca se almacenan en disco ni se transmiten por red.
2. **Principio de Kerckhoffs:** No existen *peppers* secretos hardcodeados; la seguridad recae íntegramente en la entropía del patrón + ritmo y en el costo computacional de la KDF.
3. **Sin Sesgo Modular ni Repetición:** La extracción de caracteres utiliza expansión de flujo mediante `HMAC-SHA256` en modo contador y **muestreo por rechazo** (*rejection sampling*), seguida de permutación uniforme Fisher-Yates.

---

## 2. Entradas Normalizadas

| Parámetro | Tipo | Regla de validación / normalización |
| :--- | :--- | :--- |
| `pattern` | `int[]` | Secuencia de nodos $i_k \in \{1..9\}$ en la cuadrícula $3\times 3$ (fila mayor, de arriba-izquierda `1` a abajo-derecha `9`). Longitud $n \ge 3$. No se permiten duplicados consecutivos ($i_k \neq i_{k-1}$). |
| `rhythm` | `'R' \| 'N' \| 'L' \| 'OFF'` | Bucket de duración total $T$ entre el primer y último nodo: `'R'` ($T < 3000\text{ ms}$), `'N'` ($3000 \le T \le 6000\text{ ms}$), `'L'` ($T > 6000\text{ ms}$), u `'OFF'` (modo sin ritmo). |
| `service` | `string` | `trim().toLowerCase()`. Obligatorio (no vacío). Ej.: `"github"`. |
| `account` | `string` | `trim().toLowerCase()`. Opcional (puede ser `""`). Ej.: `"usuario@ejemplo.com"`. |
| `version` | `int` | Entero $\ge 1$. Por defecto `1`. |
| `profile` | `enum \| custom` | `'safe_16'` (defecto), `'safe_32'`, `'safe_64'`, `'alnum_12'`, `'alnum_8'`, o perfil parametrizado `'custom_<len>_<flags>'` con $4 \le \text{len} \le 64$ y `flags` subconjunto no vacío en orden canónico de `ulds` (ej. `custom_4_d`, `custom_6_d`, `custom_20_ulds`). |
| `kdf` | `enum` | `'v1-pbkdf2-600k'` (defecto, $600\,000$ iteraciones) o `'v1-pbkdf2-100k'` ($100\,000$ iteraciones). |

---

## 3. Submatriz Pitagórica $S(i_0)$

Dado el nodo inicial $i_0 \in \{1..9\}$ y cualquier nodo $i_k \in \{1..9\}$ de la secuencia:

```text
rowOffset = ((i_0 - 1) // 3) * 3
colOffset = ((i_0 - 1) % 3) * 3
localRow  = ((i_k - 1) // 3) + 1
localCol  = ((i_k - 1) % 3) + 1
pyth(i_0, i_k) = (rowOffset + localRow) * (colOffset + localCol)
```

---

## 4. Serialización Canónica y KDF

1. **Camino canónico:**
   ```text
   node_path = join("|", for i_k in pattern: f"{i_k}:{pyth(i_0, i_k)}")
   ```
2. **Entrada de secreto (UTF-8):**
   ```text
   password_input = f"kassim:v1:{node_path}#{rhythm}"
   ```
3. **Sal con separación de dominio (UTF-8):**
   ```text
   salt = f"kassim:v1:{service}:{account}:{version}:{profile}"
   ```
4. **Derivación (`PBKDF2-HMAC-SHA256`):**
   ```text
   DK = PBKDF2-HMAC-SHA256(
       password   = UTF8(password_input),
       salt       = UTF8(salt),
       iterations = 600000 (o 100000),
       dkLen      = 32
   )
   ```
   `DK` tiene exactamente **32 bytes (256 bits)**.

---

## 5. Huella Visual (*Visual Fingerprint*)

Permite al usuario confirmar que reprodujo correctamente su patrón + ritmo sin revelar la contraseña:

```text
fp_hash     = SHA-256(UTF8("kassim:v1:fp:") || DK)
fingerprint = UPPERCASE_HEX(fp_hash[0..2])   // 4 caracteres hexadecimales, ej. "A3F9"
```

---

## 6. Expansión de Flujo y Mapeo sin Sesgo

### 6.1. Flujo determinístico de bytes (`ByteStream`)
Para cada bloque $c = 1, 2, 3, \dots$ (entero de 32 bits sin signo en *big-endian*, `uint32_be(c)`):

```text
block_c = HMAC-SHA256(key = DK, msg = UTF8("kassim:v1:expand:") || uint32_be(c))
```

Los bytes se consumen secuencialmente desde `block_1 || block_2 || ...` bajo demanda.

### 6.2. Muestreo uniforme por rechazo (`sampleUniform(stream, n)`)
Para $1 \le n \le 256$:

```text
limit = (256 // n) * n
repeat:
    b = next_byte(stream)
until b < limit
return b % n
```

### 6.3. Alfabetos sin ambigüedad visual
Se excluyen `0`, `O`, `1`, `l`, `I`:

- `UPPER       = "ABCDEFGHJKLMNPQRSTUVWXYZ"` (24 caracteres)
- `LOWER       = "abcdefghijkmnopqrstuvwxyz"` (25 caracteres)
- `DIGITS      = "23456789"` (8 caracteres, usados cuando hay letras)
- `DIGITS_FULL = "0123456789"` (10 caracteres, usados cuando `flags == "d"` solo numérico)
- `SYMBOLS     = "!@#$%^&*()-_=+[]{}"` (18 caracteres)
- `SAFE_ALL    = UPPER + LOWER + DIGITS + SYMBOLS` (75 caracteres)
- `ALNUM_ALL   = UPPER + LOWER + DIGITS` (57 caracteres)

### 6.4. Construcción y permutación Fisher-Yates
Para cualquier perfil resuelto a `(L, flags)` (`safe_16` = `(16, "ulds")`, `alnum_12` = `(12, "uld")`, `custom_4_d` = `(4, "d")`, etc.):
1. Seleccionar 1 carácter garantizado de cada conjunto activo en `flags` (en orden `u`, `l`, `d`, `s`) usando `sampleUniform`. Si `flags == "d"`, el conjunto `d` es `DIGITS_FULL`; en caso contrario es `DIGITS`.
2. Seleccionar los $L - |\text{flags}|$ caracteres restantes de la concatenación (en orden `u`, `l`, `d`, `s`) de los conjuntos activos usando `sampleUniform`.
3. Aplicar permutación **Fisher-Yates** de $i = L - 1$ hasta $1$:
   `j = sampleUniform(stream, i + 1)` e intercambiar `chars[i]` con `chars[j]`.

---

## 7. Vectores de Prueba Oficiales

Los vectores de verificación normativa se encuentran en `spec/test_vectors.json` y deben ser validados automáticamente por la suite de pruebas tanto de Python (`cli/kassim_cli.py`) como de la PWA (`pwa/`).

