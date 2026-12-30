import runpy
import unittest
from pathlib import Path


flags = runpy.run_path(Path(__file__).with_name("selfhost-flags.py"))
policy_errors = flags["policy_errors"]
PINS = flags["PINS"]


class SelfHostFlagPolicy(unittest.TestCase):
    def test_flag_declarations_are_never_silently_lost(self):
        parse = flags["parse_flags"]
        self.assertEqual(
            parse('defineFlag({key: "enable-b"}) defineFlag({env: "LOCAL"}) defineFlag({key: "enable-a"})'),
            ["enable-a", "enable-b"],
        )
        for call in ("defineFlag(config)", "defineFlag({key: name})",
                     "defineFlag({env: computed})", "defineFlag({...flags})"):
            with self.subTest(call=call), self.assertRaises(SystemExit):
                parse("defineFlag({key: 'ok'})\n" + call)

    def test_a_flag_names_its_build_variable_as_the_web_app_does(self):
        self.assertEqual(flags["variable"]("enable-passwords-v1"), "VITE_ENABLE_PASSWORDS_V1")

    def test_pins_can_supply_flags_and_keep_installation_options(self):
        content = f"""VITE_ENABLE_GANTT=true
{PINS}
VITE_ENABLE_HOSTED_IMPORT=false
VITE_WORKSPACE_MODE=private
"""
        self.assertEqual(policy_errors(content, {"VITE_ENABLE_GANTT", "VITE_ENABLE_HOSTED_IMPORT"}), [])

    def test_new_and_retired_flags_require_review(self):
        content = f"VITE_ENABLE_RETIRED=true\n{PINS}\n"
        self.assertEqual(
            policy_errors(content, {"VITE_ENABLE_HOSTED_IMPORT"}),
            ["Choose a value for VITE_ENABLE_HOSTED_IMPORT.", "Remove retired generated flag VITE_ENABLE_RETIRED."],
        )

    def test_conflicting_or_ambiguous_values_are_refused(self):
        content = f"""VITE_ENABLE_GANTT=true
{PINS}
export VITE_ENABLE_GANTT=false
VITE_ENABLE_HOSTED_IMPORT=maybe
"""
        self.assertEqual(
            policy_errors(content, {"VITE_ENABLE_GANTT", "VITE_ENABLE_HOSTED_IMPORT"}),
            ["Declare VITE_ENABLE_GANTT only once.", "Set VITE_ENABLE_HOSTED_IMPORT to true or false."],
        )

    def test_pin_marker_must_be_an_exact_unique_line(self):
        for marker in ("", f"{PINS}\n{PINS}", f"# Refer to {PINS} here"):
            with self.subTest(marker=marker):
                self.assertEqual(
                    policy_errors(f"VITE_ENABLE_GANTT=true\n{marker}\n", {"VITE_ENABLE_GANTT"}),
                    ["Keep exactly one '# Fork pins' marker."],
                )
