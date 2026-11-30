"""Internal host entry point; no dependency installation or model calls."""

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / "vendor"))
sys.path.insert(0, str(ROOT / ("lib" if (ROOT / "lib").is_dir() else "src")))

from skill_auditor import __version__
from skill_auditor.io import AuditError, read_data, write_json
from skill_auditor.observer import HOOKS, HOOK_ALIASES, begin_observation, finish_observation, hook_configuration, mark_execution, mark_stage, observe_status, record_hook_event


def main(argv=None):
    for stream in [sys.stdout, sys.stderr]:
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description="Internal Skill audit session operations")
    commands = parser.add_subparsers(dest="operation", required=True)
    commands.add_parser("self-check")
    prepare = commands.add_parser("prepare")
    prepare.add_argument("--target", type=Path, required=True)
    prepare.add_argument("--output", type=Path, required=True)
    prepare.add_argument("--skill-root")
    prepare.add_argument("--include-dir", action="append", default=[])
    prepare.add_argument("--max-files", type=int, default=256)
    prepare.add_argument("--max-file-bytes", type=int, default=2_000_000)
    prepare.add_argument("--max-total-bytes", type=int, default=16_000_000)
    prepare.add_argument("--reuse-review", type=Path)
    intake = commands.add_parser("intake")
    intake.add_argument("--session", type=Path, required=True)
    intake.add_argument("--request", type=Path)
    watch = commands.add_parser("watch-start")
    watch.add_argument("--session", type=Path, required=True)
    watch.add_argument("--host-session", required=True)
    watch.add_argument("--agent-id")
    watch.add_argument("--monitor", action="store_true")
    for operation in ["monitor-start", "monitor-status", "monitor-stop"]:
        command = commands.add_parser(operation)
        command.add_argument("--run", type=Path, required=True)
    worker = commands.add_parser("monitor-worker")
    worker.add_argument("--run", type=Path, required=True)
    worker.add_argument("--monitor-id", required=True)
    for operation in ["watch-status", "watch-stop", "execution-start", "execution-stop"]:
        command = commands.add_parser(operation)
        command.add_argument("--run", type=Path, required=True)
    stage_start = commands.add_parser("stage-start")
    stage_start.add_argument("--run", type=Path, required=True)
    stage_start.add_argument("--name", required=True)
    stage_stop = commands.add_parser("stage-stop")
    stage_stop.add_argument("--run", type=Path, required=True)
    hook = commands.add_parser("hook-event")
    hook.add_argument("--run", type=Path, required=True)
    hook.add_argument("--event", choices=[*HOOKS, *HOOK_ALIASES], required=True)
    trace = commands.add_parser("trace-read")
    trace.add_argument("--transcript", type=Path, required=True)
    trace.add_argument("--host-session", required=True)
    trace.add_argument("--started-ms", required=True)
    trace.add_argument("--ended-ms", required=True)
    trace.add_argument("--business-started-ms")
    trace.add_argument("--business-ended-ms")
    trace.add_argument("--resource-root", action="append", default=[])
    trace.add_argument("--script-evidence", type=Path, action="append", default=[])
    trace.add_argument("--output", type=Path, required=True)
    supervised = commands.add_parser("script-run")
    supervised.add_argument("--run", type=Path, required=True)
    supervised.add_argument("--script", type=Path, required=True)
    supervised.add_argument("--cwd", type=Path)
    supervised.add_argument("--timeout-seconds", type=int, default=60)
    supervised.add_argument("arguments", nargs=argparse.REMAINDER)
    complete = commands.add_parser("complete")
    complete.add_argument("--session", type=Path, required=True)
    complete.add_argument("--review", type=Path, required=True)
    complete.add_argument("--runtime", type=Path)
    complete.add_argument("--output", type=Path, help="New public report directory; defaults to session/report")
    complete.add_argument("--export", choices=["json", "md"], action="append", default=[])
    capture = commands.add_parser("capture")
    capture.add_argument("--workspace", type=Path, required=True)
    capture.add_argument("--output", type=Path, required=True)
    compare = commands.add_parser("compare")
    compare.add_argument("--before", type=Path, required=True)
    compare.add_argument("--after", type=Path, required=True)
    compare.add_argument("--output", type=Path, required=True)
    compare.add_argument("--kind", choices=["revisions", "skill_presence"], default="revisions")
    compare.add_argument("--export", choices=["json", "md"], action="append", default=[])
    args = parser.parse_args(argv)
    if args.operation == "hook-event":
        try:
            raw = sys.stdin.read(1_100_001)
            if len(raw) > 1_100_000:
                raise ValueError("Hook input limit exceeded")
            record_hook_event(args.run, args.event, json.loads(raw))
        except (AuditError, OSError, ValueError, TypeError, KeyError):
            print("Skill Auditor observation unavailable for this event", file=sys.stderr)
        print("{}")
        return 0
    try:
        if sys.version_info < (3, 11):
            raise AuditError("Python 3.11 or newer is required")
        if args.operation in {"prepare", "intake", "complete"}:
            from skill_auditor.skill_flow import complete_session, intake_session, prepare_session
        if args.operation == "self-check":
            import markdown_it
            import yaml

            result = {"version": __version__, "python": sys.version.split()[0], "yaml": yaml.__file__, "markdown": markdown_it.__file__, "operations": ["prepare", "intake", "watch-start", "monitor-start", "monitor-status", "monitor-stop", "execution-start", "execution-stop", "stage-start", "stage-stop", "trace-read", "script-run", "watch-status", "watch-stop", "complete", "capture", "compare"], "network": False, "dependency_installation": False}
        elif args.operation == "prepare":
            result = prepare_session(args.target, args.output, skill_root=args.skill_root, include_dirs=args.include_dir, max_files=args.max_files, max_file_bytes=args.max_file_bytes, max_total_bytes=args.max_total_bytes, reuse_review=args.reuse_review)
        elif args.operation == "complete":
            result = complete_session(args.session, args.review, runtime_path=args.runtime, output=args.output, exports=tuple(args.export))
        elif args.operation == "intake":
            result = intake_session(args.session, args.request)
        elif args.operation == "watch-start":
            result = begin_observation(args.session, args.host_session, agent_id=args.agent_id)
            if result["source"] == "host_hooks":
                config = Path(result["run"]) / "hooks.json"
                write_json(config, hook_configuration(Path(__file__), Path(result["run"])))
                result["hook_configuration"] = str(config)
            if args.monitor:
                from skill_auditor.monitoring import start_monitor

                result["monitor"] = start_monitor(Path(result["run"]), Path(__file__))
        elif args.operation in {"monitor-start", "monitor-status", "monitor-stop", "monitor-worker"}:
            from skill_auditor.monitoring import monitor_status, monitor_worker, start_monitor, stop_monitor

            if args.operation == "monitor-worker":
                return monitor_worker(args.run, args.monitor_id)
            result = start_monitor(args.run, Path(__file__)) if args.operation == "monitor-start" else stop_monitor(args.run) if args.operation == "monitor-stop" else monitor_status(args.run)
        elif args.operation == "trace-read":
            from skill_auditor.execution_trace import attach_script_spans, read_host_trace, read_script_spans, timestamp_ms

            if args.output.exists():
                raise AuditError("Trace output must be new; preserve previous evidence")
            roots = {}
            for entry in args.resource_root:
                label, separator, path = entry.partition("=")
                if not separator or not label or label in roots or any(character not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-" for character in label):
                    raise AuditError("Resource roots require distinct label=path values")
                roots[label] = Path(path).resolve()
            business_started = timestamp_ms(args.business_started_ms) if args.business_started_ms is not None else None
            business_ended = timestamp_ms(args.business_ended_ms) if args.business_ended_ms is not None else None
            result = read_host_trace(args.transcript, session_id=args.host_session, started_ms=timestamp_ms(args.started_ms), ended_ms=timestamp_ms(args.ended_ms), resource_roots=roots, business_started_ms=business_started, business_ended_ms=business_ended)
            result = attach_script_spans(result, read_script_spans(args.script_evidence, resource_roots=roots, business_started_ms=business_started, business_ended_ms=business_ended))
            write_json(args.output, result)
            result = {"source": result["source"], "collection_mode": result["collection_mode"], "host_tool_calls": result["recorded_call_count"], "timed_host_calls": result["timed_call_count"], "script_calls": result["script_call_count"], "categories": result["categories"], "output": str(args.output)}
        elif args.operation == "script-run":
            from skill_auditor.execution_trace import run_script

            arguments = args.arguments[1:] if args.arguments[:1] == ["--"] else args.arguments
            executed = run_script(args.run, args.script, arguments, cwd=args.cwd, timeout_seconds=args.timeout_seconds)
            sys.stdout.write(executed["stdout"])
            sys.stderr.write(executed["stderr"])
            return executed["exit_code"]
        elif args.operation == "watch-status":
            result = observe_status(args.run)
        elif args.operation == "watch-stop":
            result = finish_observation(args.run)
        elif args.operation in {"execution-start", "execution-stop"}:
            result = mark_execution(args.run, "start" if args.operation == "execution-start" else "stop")
        elif args.operation in {"stage-start", "stage-stop"}:
            result = mark_stage(args.run, "start" if args.operation == "stage-start" else "stop", name=args.name if args.operation == "stage-start" else None)
        elif args.operation == "compare":
            from skill_auditor.comparison import compare_records
            from skill_auditor.skill_reports import write_skill_reports

            before, after = read_data(args.before), read_data(args.after)
            if not isinstance(before, dict) or not isinstance(after, dict):
                raise AuditError("Comparison records must be JSON objects")
            before, after = before.get("runtime", before), after.get("runtime", after)
            comparison = compare_records(before, after, kind=args.kind)
            report = {"schema_version": "2.0", "tool_version": __version__, "kind": "skill_comparison", "generated_at": datetime.now(timezone.utc).isoformat(), "target": f"{args.before} -> {args.after}", "target_fingerprint": "comparison", "reviewer": "paired-runtime-check", "reviewed_files": [], "findings": [], "coverage": [], "runtime": None, "comparison": comparison, "referenced_files": [], "limitations": comparison["limitations"], "summary": {"confirmed": 0, "risk": 0, "pending": 0, "unverified_areas": int(comparison["decision"] in {"not_comparable", "insufficient_evidence"})}}
            result = {"comparison": comparison, "reports": write_skill_reports(report, args.output, exports=tuple(args.export)), "gate": "blocked" if comparison["decision"] in {"regression", "not_comparable", "insufficient_evidence"} else "not_blocked"}
        else:
            from skill_auditor.artifacts import capture_artifacts

            if args.output.resolve().is_relative_to(args.workspace.resolve()):
                raise AuditError("Evidence capture must be outside the business workspace")
            result = {"schema_version": "2.0", "workspace": str(args.workspace.resolve()), "artifact_snapshot": str(args.output.resolve()), "artifact_manifest": capture_artifacts(args.workspace.resolve(), args.output.resolve())}
            write_json(args.output.parent / (args.output.name + ".manifest.json"), result)
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except (AuditError, OSError, ValueError, zipfile.BadZipFile) as error:
        print(json.dumps({"status": "error", "message": str(error)}, ensure_ascii=False), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())