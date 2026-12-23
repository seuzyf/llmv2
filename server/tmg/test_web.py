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


    def test_ask_continuation_on_length(self):
        replies = [
            {"finish_reason": "length", "message": {"content": "<think>思考</think>前半部分 [E0001]"}},
            {"finish_reason": "stop", "message": {"content": "后半部分完成 [E0002]"}},
        ]
        with patch.object(web, "_request_completion", side_effect=replies) as mocked:
            result = web.ask("输出报告", {"a": 1}, 6000)
        self.assertEqual(mocked.call_count, 2)
        self.assertIn("前半部分 [E0001]", result)
        self.assertIn("后半部分完成 [E0002]", result)

    def test_batch_shrink_on_length_truncation(self):
        (self.files / "技术标准.txt").write_text("生产设备技术标准 指标项\n" * 3500 + "末行验证", "utf8")
        self.prepare("{}")
        calls = []

        def answer(prompt, data, limit):
            if isinstance(data, list):
                return "汇总结论：通过 [E0001]"
            units = next(iter(data.values()))
            calls.append(len(units))
            if len(calls) == 1:
                raise web.LengthTruncatedError("模拟输出截断")
            return f"记录 [{units[0][0]}]"

        steps = []
        def capture(**kw):
            if "step" in kw:
                steps.append(kw["step"]["phase"])

        with patch.object(web, "ask", side_effect=answer), patch.object(web, "emit", side_effect=capture):
            result = web.audit(self.folder, self.db, dict(taskId="standard_completeness", roles=self.roles))
        self.assertGreater(calls[0], calls[1])
        self.assertIn("retry", steps)
        self.assertIn("verify", steps)
        self.assertEqual(result["verdict"], "通过")
        self.assertTrue(result["summary"])

    def test_verdict_and_partial_mode(self):
        self.assertEqual(web.extract_verdict("最终结论：通过 [E0001]", missing_required=["需求评审表"]), "证据不足")
        self.assertEqual(web.extract_verdict("存在严重异常 [E0001]", missing_required=["需求评审表"]), "异常")
        self.assertEqual(web.extract_verdict("最终结论：不通过 [E0001]"), "异常")
        (self.files / "技术标准.txt").write_text("设备精度 ±0.02mm", "utf8")
        self.prepare("{}")
        with patch.object(web, "ask", return_value="最终结论：通过 [E0001]"):
            result = web.audit(
                self.folder, self.db, dict(taskId="req_satisfaction", roles=self.roles, partial=True)
            )
        self.assertEqual(result["verdict"], "证据不足")
        self.assertTrue(any("需求评审表" in m for m in result["missingRequired"]))


if __name__ == "__main__":
    unittest.main()
