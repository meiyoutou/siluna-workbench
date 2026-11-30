"""Business Skill auditing with explicit evidence and execution boundaries.

Version 2.2.2 (2026-11-08 multi-round optimization):
- Static: F01-F08 deterministic format/reference/CLI-contract checks (S006 directory match, S007 script argparse contract) + A01-A08 evidence-backed authoring review.
- Dynamic: Owned per-run background monitor process (monitoring.py), ordered lifecycle event stream (lifecycle.jsonl), full host tool trace + script process spans.
"""

__version__ = "2.2.2"