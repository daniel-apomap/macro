import unittest

from check_overlay import api, check


def render(folder=None, cleanup=None, room=None):
    """Build only the Deployment and route fields the release check needs."""
    resources = {}
    for name, settings in (
        (
            "workspace-storage",
            {
                "ENVIRONMENT": "prod",
                "DSS_SQS_CONSUMERS_ENABLED": "false",
                "DSS_PRIVATE_PDF_READS": "true",
                "DSS_PRIVATE_DRIVE_UPLOADS": "true",
                "DSS_PRIVATE_FOLDER_DUPLICATION": folder,
                "DSS_PRIVATE_FILE_CLEANUP": cleanup,
            },
        ),
        ("workspace-documents", {"ENVIRONMENT": "prod", "WORKSPACE_NATIVE_FOLDER_COPY_ENABLED": room}),
    ):
        container = {
            "name": "api",
            "image": f"registry.example.test/{name}@sha256:" + "a" * 64,
            "env": [{"name": key, "value": value} for key, value in settings.items() if value is not None],
        }
        resources["apps/v1", "Deployment", "macro-pilot", name] = {
            "spec": {"template": {"spec": {"containers": [container]}}}
        }
    resources["v1", "ConfigMap", "macro-pilot", "gateway"] = {"data": {"routes": "baseline"}}
    return resources


class OverlayCheckTest(unittest.TestCase):
    def test_accepts_independent_copy_and_cleanup_steps(self):
        check(render(), render("folders_only"), "folders_only", "disabled", False)
        check(render(cleanup="drain"), render(cleanup="postgres"), "off", "postgres", False)
        check(render(cleanup="postgres"), render(cleanup="drain"), "off", "drain", False)
        check(
            render("binary", "drain", "true"),
            render("binary_and_markdown", "drain", "true"),
            "binary_and_markdown", "drain", True,
        )
        check(
            render("binary_and_markdown", "postgres", "true"),
            render("binary_drain", "drain", "true"),
            "binary_drain", "drain", True,
        )
        check(
            render("binary_drain", "drain", "true"),
            render("folders_only", "disabled", "false"),
            "folders_only", "disabled", False,
        )

    def test_rejects_skipped_stages(self):
        for previous, proposed, expected, error in (
            ({}, {"cleanup": "postgres"}, ("off", "postgres", False), "receipt capture"),
            (
                {"cleanup": "drain"}, {"cleanup": "drain", "folder": "binary_and_markdown", "room": "true"},
                ("binary_and_markdown", "drain", True), "roll out the room service",
            ),
            ({"cleanup": "postgres"}, {}, ("off", "disabled", False), "switch cleanup to drain"),
            (
                {"cleanup": "drain"}, {"cleanup": "postgres", "folder": "binary"},
                ("binary", "postgres", False), "in a separate settings change",
            ),
            (
                {"folder": "binary", "cleanup": "drain"}, {"cleanup": "drain"},
                ("off", "drain", False), "switch copying to binary_drain",
            ),
            (
                {"folder": "binary_and_markdown", "cleanup": "drain", "room": "true"},
                {"folder": "binary", "cleanup": "drain", "room": "false"},
                ("binary", "drain", False), "stop DSS ticket staging first",
            ),
        ):
            with self.subTest(previous=previous, proposed=proposed):
                with self.assertRaisesRegex(ValueError, error):
                    check(render(**previous), render(**proposed), *expected)

    def test_rejects_other_changes_and_ambiguous_settings(self):
        candidate = render("folders_only")
        candidate["v1", "ConfigMap", "macro-pilot", "gateway"]["data"]["routes"] = "changed"
        with self.assertRaisesRegex(ValueError, "outside the lifecycle settings"):
            check(render(), candidate, "folders_only", "disabled", False)

        candidate = render("folders_only")
        api(candidate, "workspace-storage")["env"].append(
            {"name": "DSS_PRIVATE_FOLDER_DUPLICATION", "value": "folders_only"}
        )
        with self.assertRaisesRegex(ValueError, "one supported literal value"):
            check(render(), candidate, "folders_only", "disabled", False)

        with self.assertRaisesRegex(ValueError, "do not match the requested settings"):
            check(render(), render(), "folders_only", "disabled", False)

    def test_requires_worker_free_settings(self):
        before, candidate = render(), render("folders_only")
        for resource in (before, candidate):
            api(resource, "workspace-storage")["env"].append(
                {"name": "DSS_PRIVATE_DRIVE_SEARCH_ENABLED", "value": "true"}
            )
        with self.assertRaisesRegex(ValueError, "worker-free Drive profile"):
            check(before, candidate, "folders_only", "disabled", False)


if __name__ == "__main__":
    unittest.main()
