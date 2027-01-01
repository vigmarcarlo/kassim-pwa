#!/usr/bin/env python3
"""
Kassim-Spec v1.0 — Implementación de referencia CLI (Zero Dependencies).

Permite regenerar cualquier credencial de Kassim de forma independiente,
offline y auditable usando únicamente la biblioteca estándar de Python.
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import struct
import sys
from pathlib import Path
from typing import Dict, List, Sequence, Tuple

UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ"
LOWER = "abcdefghijkmnopqrstuvwxyz"
DIGITS = "23456789"
SYMBOLS = "!@#$%^&*()-_=+[]{}"
SAFE_ALL = UPPER + LOWER + DIGITS + SYMBOLS
ALNUM_ALL = UPPER + LOWER + DIGITS

PROFILES: Dict[str, Tuple[int, bool]] = {
    "safe_16": (16, True),
    "safe_32": (32, True),
    "safe_64": (64, True),
    "alnum_12": (12, False),
    "alnum_8": (8, False),
}

KDF_ITERATIONS: Dict[str, int] = {
    "v1-pbkdf2-600k": 600_000,
    "v1-pbkdf2-100k": 100_000,
}

VALID_RHYTHMS = {"R", "N", "L", "OFF"}


def pythagoras_value(first_node: int, current_node: int) -> int:
    row_offset = ((first_node - 1) // 3) * 3
    col_offset = ((first_node - 1) % 3) * 3
    local_row = ((current_node - 1) // 3) + 1
    local_col = ((current_node - 1) % 3) + 1
    return (row_offset + local_row) * (col_offset + local_col)


def validate_pattern(pattern: Sequence[int]) -> List[int]:
    nodes = [int(n) for n in pattern]
    if len(nodes) < 3:
        raise ValueError("El patrón debe contener al menos 3 nodos.")
    for i, node in enumerate(nodes):
        if node < 1 or node > 9:
            raise ValueError(f"Nodo fuera de rango (1..9): {node}")
        if i > 0 and nodes[i - 1] == node:
            raise ValueError("No se permiten nodos duplicados consecutivos.")
    return nodes


class _ByteStream:
    def __init__(self, dk: bytes) -> None:
        self._dk = dk
        self._counter = 0
        self._buf = b""
        self._pos = 0

    def next_byte(self) -> int:
        if self._pos >= len(self._buf):
            self._counter += 1
            msg = b"kassim:v1:expand:" + struct.pack(">I", self._counter)
            self._buf = hmac.new(self._dk, msg, hashlib.sha256).digest()
            self._pos = 0
        b = self._buf[self._pos]
        self._pos += 1
        return b

    def sample_uniform(self, n: int) -> int:
        if n < 1 or n > 256:
            raise ValueError(f"n fuera de rango: {n}")
        limit = (256 // n) * n
        while True:
            b = self.next_byte()
            if b < limit:
                return b % n


def derive_credential(
    pattern: Sequence[int],
    rhythm: str,
    service: str,
    account: str = "",
    version: int = 1,
    profile: str = "safe_16",
    kdf: str = "v1-pbkdf2-600k",
) -> Dict[str, str]:
    nodes = validate_pattern(pattern)
    rhythm_norm = rhythm.strip().upper()
    if rhythm_norm not in VALID_RHYTHMS:
        raise ValueError(f"Ritmo inválido: {rhythm}. Use uno de {sorted(VALID_RHYTHMS)}.")

    service_norm = service.strip().lower()
    if not service_norm:
        raise ValueError("El nombre del servicio no puede estar vacío.")

    account_norm = account.strip().lower()
    if version < 1:
        raise ValueError("La versión debe ser un entero >= 1.")

    if profile not in PROFILES:
        raise ValueError(f"Perfil inválido: {profile}. Use uno de {list(PROFILES.keys())}.")
    if kdf not in KDF_ITERATIONS:
        raise ValueError(f"KDF inválido: {kdf}. Use uno de {list(KDF_ITERATIONS.keys())}.")

    first = nodes[0]
    node_path = "|".join(f"{node}:{pythagoras_value(first, node)}" for node in nodes)
    password_input = f"kassim:v1:{node_path}#{rhythm_norm}".encode("utf-8")
    salt = f"kassim:v1:{service_norm}:{account_norm}:{version}:{profile}".encode("utf-8")

    dk = hashlib.pbkdf2_hmac("sha256", password_input, salt, KDF_ITERATIONS[kdf], dklen=32)
    fp_hash = hashlib.sha256(b"kassim:v1:fp:" + dk).digest()
    fingerprint = fp_hash[:2].hex().upper()

    length, use_symbols = PROFILES[profile]
    stream = _ByteStream(dk)

    chars: List[str] = [
        UPPER[stream.sample_uniform(len(UPPER))],
        LOWER[stream.sample_uniform(len(LOWER))],
        DIGITS[stream.sample_uniform(len(DIGITS))],
    ]
    if use_symbols:
        chars.append(SYMBOLS[stream.sample_uniform(len(SYMBOLS))])
        alphabet = SAFE_ALL
    else:
        alphabet = ALNUM_ALL

    while len(chars) < length:
        chars.append(alphabet[stream.sample_uniform(len(alphabet))])

    for i in range(length - 1, 0, -1):
        j = stream.sample_uniform(i + 1)
        chars[i], chars[j] = chars[j], chars[i]

    return {
        "node_path": node_path,
        "dk_hex": dk.hex(),
        "fingerprint": fingerprint,
        "password": "".join(chars),
    }


def verify_vectors(vectors_path: Path) -> int:
    data = json.loads(vectors_path.read_text(encoding="utf-8"))
    vectors = data["vectors"]
    for idx, vec in enumerate(vectors, start=1):
        inp = vec["input"]
        exp = vec["expected"]
        got = derive_credential(**inp)
        for field in ("node_path", "dk_hex", "fingerprint", "password"):
            if got[field] != exp[field]:
                print(
                    f"[FAIL] Vector #{idx} ({vec['name']}) campo '{field}':\n"
                    f"  esperado: {exp[field]}\n"
                    f"  obtenido: {got[field]}",
                    file=sys.stderr,
                )
                return 1
        print(f"[PASS] Vector #{idx}: {vec['name']} (fp={got['fingerprint']})")
    print(f"\nTodos los {len(vectors)} vectores de Kassim-Spec v1.0 verificados correctamente.")
    return 0


def parse_pattern_arg(raw: str) -> List[int]:
    cleaned = raw.replace(",", " ").replace("-", " ").split()
    if len(cleaned) == 1 and cleaned[0].isdigit() and len(cleaned[0]) >= 3:
        return [int(ch) for ch in cleaned[0]]
    return [int(x) for x in cleaned]


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Kassim-Spec v1.0 — Generador determinístico de credenciales offline."
    )
    parser.add_argument("--pattern", help="Secuencia de nodos 1..9 (ej. '1,5,9,6' o '1596')")
    parser.add_argument("--rhythm", default="N", choices=["R", "N", "L", "OFF"])
    parser.add_argument("--service", help="Nombre del servicio (ej. github)")
    parser.add_argument("--account", default="", help="Usuario o email (opcional)")
    parser.add_argument("--version", type=int, default=1, help="Versión de rotación (>=1)")
    parser.add_argument("--profile", default="safe_16", choices=list(PROFILES.keys()))
    parser.add_argument("--kdf", default="v1-pbkdf2-600k", choices=list(KDF_ITERATIONS.keys()))
    parser.add_argument("--verify", metavar="JSON_PATH", help="Verifica un archivo test_vectors.json")
    args = parser.parse_args()

    if args.verify:
        return verify_vectors(Path(args.verify))

    if not args.pattern or not args.service:
        parser.error("Debe especificar --pattern y --service (o usar --verify).")

    result = derive_credential(
        pattern=parse_pattern_arg(args.pattern),
        rhythm=args.rhythm,
        service=args.service,
        account=args.account,
        version=args.version,
        profile=args.profile,
        kdf=args.kdf,
    )
    print(f"Fingerprint : {result['fingerprint']}")
    print(f"Password    : {result['password']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

