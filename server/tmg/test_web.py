"""Web adapter regression tests. The model is mocked, parsers and SQLite are real."""

import os
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parent / "scripts"))
import web


class WebTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.files = self.folder / "inputs" / "1"
        self.files.mkdir(parents=True)
        web.BASE = "http://localhost:1234/v1"
        for mock in (
            patch.object(web, "emit"),
            patch.dict(os.environ, TMG_WINDOW="32768", TMG_OUTPUT="6000"),
        ):
            mock.start()
            self.addCleanup(mock.stop)

    def prepare(self, response):
        with patch.object(web, "ask", return_value=response):
            self.plan = web.prepare(self.folder)
        self.roles = {n["id"]: n["role"] for n in self.plan["nodes"]}
        self.db = web.skill._db_connect(self.folder / "index")
        self.addCleanup(self.db.close)

    def test_classify_and_requirements(self):
        (self.files / "unknown.txt").write_text("设备公差要求", "utf8")
        self.prepare('{"F0001":{"role":"technical_standard","reason":"技术要求"}}')
        self.assertEqual(self.roles["F0001"], "technical_standard")
        self.assertEqual(len(self.plan["tasks"]), 14)
        self.assertEqual(len(self.plan["materials"]), 9)
        with self.assertRaisesRegex(ValueError, "需求评审表"):
            web.plan_task(self.db, self.folder, dict(roles=self.roles, taskId="req_satisfaction"))
        self.roles["F0001"] = "tech_evaluation_report"
        task, scope, missing = web.plan_task(
            self.db, self.folder, dict(roles=self.roles, taskId="framework_equipment")
        )
        self.assertIn("F0001", scope)
        self.assertEqual(task["id"], "framework_equipment")

    def test_nested_evidence_and_comparison(self):
        with zipfile.ZipFile(self.files / "archive.zip", "w") as z:
            z.writestr("v1/技术标准.txt", "流量 10 L/min")
            z.writestr("v2/技术标准.txt", "流量 8 L/min")
            z.writestr("损坏.xlsx", b"PK\x03\x04corrupt")
        self.prepare("invalid json")
        self.assertTrue(self.plan["warnings"])
        hits = web.lookup(self.db, {"query": "流量"})
        self.assertEqual(hits["total"], 2)
        first = web.lookup(self.db, {"id": hits["hits"][0]["unit_id"]})
        self.assertIn("archive.zip", first["citation"]["citation_path"])
        self.assertIn("10 L/min", first["parts"][0]["text"])
        damaged = next(n for n in self.plan["nodes"] if n["name"] == "损坏.xlsx")
        self.assertFalse(damaged["readable"])
        self.roles[damaged["id"]] = "tech_evaluation_report"
        with self.assertRaisesRegex(ValueError, "不可读"):
            web.plan_task(self.db, self.folder, dict(taskId="framework_equipment", roles=self.roles))

    def test_reject_fabricated_reference(self):
        (self.files / "技术标准.txt").write_text("技术指标 1", "utf8")
        self.prepare("{}")
        with patch.object(web, "ask", return_value="问题 [E9999]"), self.assertRaisesRegex(
            ValueError, "范围外"
        ):
            web.audit(self.folder, self.db, dict(taskId="standard_completeness", roles=self.roles))

    def test_multibatch_resume(self):
        (self.files / "技术标准.txt").write_text("生产设备技术标准 版本一\n" * 3500 + "尾行验证", "utf8")
        self.prepare("{}")
        args = dict(taskId="standard_completeness", roles=self.roles)
        starts = []

        def answer(prompt, data, limit):
            if isinstance(data, list):
                return "复核 [E0001]"
            units = next(iter(data.values()))
            starts.append(units[0][0])
            if len(starts) == 2:
                raise ValueError("模拟中断")
            return f"记录 [{units[0][0]}]"

        with patch.object(web, "ask", side_effect=answer):
            with self.assertRaisesRegex(ValueError, "模拟中断"), self.db:
                web.audit(self.folder, self.db, args)
            result = web.audit(self.folder, self.db, args)
        self.assertGreater(result["batches"], 1)
        self.assertEqual(starts[1], starts[2])
        self.assertEqual(starts.count("E0001"), 1)
        self.assertEqual(result["units"], self.plan["nodes"][0]["count"])
        self.assertEqual(web.lookup(self.db, dict(query="尾行验证"))["total"], 1)


if __name__ == "__main__":
    unittest.main()
