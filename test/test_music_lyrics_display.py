"""Exercise the real LCD text updater without importing GPIO/camera workers."""
import ast
from pathlib import Path
import unittest


class LyricDisplayTest(unittest.TestCase):
    def make_display(self):
        source = Path(__file__).resolve().parents[1] / "python/chatbot-ui.py"
        tree = ast.parse(source.read_text())
        function = next(node for node in tree.body
                        if isinstance(node, ast.FunctionDef) and node.name == "update_display_data")
        env = {name: None for node in ast.walk(function)
               if isinstance(node, ast.Global) for name in node.names}
        env.update({"TextUtils": type("TextUtils", (), {
            "clean_line_image_cache": staticmethod(lambda: None)}),
            "current_text": "Một câu dài hơn", "current_status": "music",
            "current_transaction_id": 1, "current_scroll_top": 20})
        module = ast.Module(body=[function], type_ignores=[])
        exec(compile(module, str(source), "exec"), env)
        return env

    def test_music_replaces_prefix_and_resets_scroll(self):
        env = self.make_display()
        env["update_display_data"](status="music", text="Một câu", transaction_id=1)
        self.assertEqual(env["current_text"], "Một câu")
        self.assertEqual(env["current_scroll_top"], 0)

    def test_tts_keeps_regressive_stream_protection(self):
        env = self.make_display()
        env["update_display_data"](status="answering", text="Một câu", transaction_id=1)
        self.assertEqual(env["current_text"], "Một câu dài hơn")


if __name__ == "__main__":
    unittest.main()
