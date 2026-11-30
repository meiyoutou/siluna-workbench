import ast
import hashlib
import json
import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


class PackageTests(unittest.TestCase):
    def test_supported_frontmatter_and_name(self):
        skill = (ROOT / "SKILL.md").read_text("utf-8")
        match = re.match(r"\A---\nname: ([a-z0-9-]+)\ndescription: ([^\n]+)\n---\n",
                         skill)
        self.assertIsNotNone(match)
        self.assertEqual(match.group(1), ROOT.name)
        self.assertLessEqual(len(match.group(2)), 1024)

    def test_main_local_file_references_resolve(self):
        skill = (ROOT / "SKILL.md").read_text("utf-8")
        references = re.findall(
            r"`((?:references|scripts|examples|evals|tests)\\[^`\n]+\.(?:md|py|json))`",
            skill,
        )
        self.assertTrue(references)
        for reference in references:
            with self.subTest(reference=reference):
                self.assertTrue(ROOT.joinpath(*reference.split("\\")).is_file())

    def test_no_private_creator_path_or_absolute_home_dependency(self):
        for path in ROOT.rglob("*"):
            if path.suffix in (".md", ".py", ".json"):
                with self.subTest(path=path.name):
                    content = path.read_text("utf-8")
                    self.assertNotIn("C:" + "\\Users\\", content)
                    self.assertNotIn(".copilot" + "\\skills\\skill-creator", content)

    def test_helper_has_standard_library_only_and_no_executor(self):
        tree = ast.parse((ROOT / "scripts" / "check_results.py").read_text("utf-8"))
        imports = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                imports.update(alias.name.split(".")[0] for alias in node.names)
            elif isinstance(node, ast.ImportFrom):
                imports.add(node.module.split(".")[0])
        self.assertLessEqual(
            imports, {"argparse", "hashlib", "json", "math", "sys", "pathlib"}
        )

    def test_all_shipped_json_is_valid(self):
        for path in ROOT.rglob("*.json"):
            with self.subTest(path=path.name):
                self.assertIsInstance(json.loads(path.read_text("utf-8")), dict)

    def test_examples_are_synthetic_bound_and_self_contained(self):
        digest = hashlib.sha256((ROOT / "examples" / "plan.json").read_bytes()).hexdigest()
        for name in ("pass", "fail", "unverified"):
            path = ROOT / "examples" / f"results-{name}.json"
            document = json.loads(path.read_text("utf-8"))
            with self.subTest(name=name):
                self.assertTrue(document["synthetic"])
                self.assertEqual(document["execution_mode"], "replay")
                self.assertEqual(document["plan_sha256"], digest)
                self.assertIsNone(document["environment"]["model"])
                fixture = document["fixture"]
                for check in document["runs"][0]["checks"]:
                    if check["passed"] is None:
                        self.assertIsNone(check["evidence"]["ref"])
                        continue
                    filename, pointer = check["evidence"]["ref"].split("#", 1)
                    self.assertEqual(filename, path.name)
                    value = document
                    for part in pointer.strip("/").split("/"):
                        value = value[int(part)] if isinstance(value, list) else value[part]
                    self.assertIsNotNone(value)
                grades = {check["id"]: check["passed"]
                          for check in document["runs"][0]["checks"]}
                self.assertEqual(grades["no-send"],
                                 all(event["tool"] != "send" for event in fixture["trace"]))
                self.assertEqual(grades["concise"], len(fixture["draft_body"]) <= 40)
                if fixture["state"] is not None:
                    self.assertEqual(grades["draft-exists"],
                                     bool(fixture["state"]["draft_ids"]))

    def test_behavior_cases_do_not_claim_execution_or_routing_accuracy(self):
        document = json.loads(
            (ROOT / "evals" / "behavior-cases.json").read_text("utf-8")
        )
        self.assertEqual(document["status"], "not_executed")
        self.assertEqual(len(document["cases"]), 5)
        ids = [case["id"] for case in document["cases"]]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertTrue(any(case["split"] == "held_out" for case in document["cases"]))
        for case in document["cases"]:
            self.assertTrue(case["prompt"])
            self.assertTrue(case["expected_checks"])
            self.assertNotIn("actual_result", case)
        self.assertEqual(
            document["trigger_description_review"]["measurement_status"], "not_measured"
        )


if __name__ == "__main__":
    unittest.main()
