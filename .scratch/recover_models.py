"""Reconstruct modules/chem/models.py from the source feature branch."""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT.parent / 'BCLRM-Lims' / 'app' / 'models.py'
DST = ROOT / 'modules' / 'chem' / 'models.py'

lines = SRC.read_text(encoding='utf-8').replace('\r\n', '\n').splitlines()
consts = '\n'.join(lines[27:29])
first = '\n'.join(lines[241:360])
second = '\n'.join(lines[2005:2445])
header = '''"""Chemical domain ORM models (modules/chem): substance, lot, bottle, placement,
controlled list and the reagent document flow, plus chemical experiments.

Imported by app/models.py so Base.metadata registers them on start-up; the
tables are created by migrations/versions/chem_0001..chem_0007.py.
"""
from __future__ import annotations

from datetime import date, datetime

from sqlalchemy import (BigInteger, Boolean, Date, DateTime, Float, ForeignKey,
                        Index, Integer, String, Text, UniqueConstraint, text)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base

'''
DST.write_text(header + consts + '\n\n' + first + '\n\n' + second + '\n', encoding='utf-8', newline='\n')
print('WROTE', DST, len((header + consts + first + second).splitlines()))
