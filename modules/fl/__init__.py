"""The formlab module: formulations, ingredients and their compliance.

The whole module is gated by one switch (modules/registry.py). With it off,
nothing here registers: no routes, no navigation, no seeds, no audit or sync
tables, no templates, no translations and no frontend blocks. The tables and
the migration chain stay, so turning it on again finds the data as it was.
"""
