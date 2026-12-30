import json
from pathlib import Path
import stat
import tempfile
import unittest
from configure import config, local_config, local_ready, prepare, ready, valid_values, env_contents, atomic, KEYS, POLICY


def payload():
    return config(Path("/node"),Path("/bridge"),Path("/qb"),Path("/rig"),Path("/drafts"))


def values():
    return dict(zip(KEYS, ["sk-ant-fixture-only-not-real", "fixture.discord.token-only", "123456789012345678", "234567890123456789"]))


class TestPilotConfig(unittest.TestCase):
    def test_policy(self):
        c=payload()
        self.assertEqual(c["platform_toolsets"]["discord"], ["qubicle"])
        self.assertEqual(c["discord"]["dm_policy"], "disabled")
        self.assertFalse(c["terminal"]["docker_network"])
        self.assertEqual(c["terminal"]["docker_volumes"], [])
        self.assertEqual(c["terminal"]["docker_forward_env"], [])
        self.assertEqual(len(c["mcp_servers"]["qubicle"]["tools"]["include"]), 4)
        self.assertFalse(c["mcp_servers"]["qubicle"]["tools"]["resources"])
        self.assertFalse(c["mcp_servers"]["qubicle"]["tools"]["prompts"])
        self.assertNotIn("ANTHROPIC_API_KEY", json.dumps(c))

    def test_prepare_idempotent_refuses_changed_or_link(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"profile"
            prepare(p,payload(),"test soul")
            self.assertEqual(stat.S_IMODE(p.stat().st_mode),0o700)
            self.assertEqual(stat.S_IMODE((p/"config.yaml").stat().st_mode),0o600)
            self.assertEqual(json.loads((p/"config.yaml").read_text()),payload())
            prepare(p,payload(),"test soul")
            self.assertFalse(ready(p))
            (p/"SOUL.md").write_text("different")
            with self.assertRaises(ValueError): prepare(p,payload(),"test soul")
            (p/"SOUL.md").unlink()
            (p/"SOUL.md").symlink_to(p/"config.yaml")
            with self.assertRaises(ValueError): prepare(p,payload(),"test soul")

    def test_local_profile_isolated_and_fail_closed(self):
        c=local_config(Path("/node"),Path("/bridge"),Path("/qb"),Path("/rig"),Path("/drafts"))
        self.assertEqual(c["model"]["provider"], "openai-codex")
        self.assertEqual(c["model"]["openai_runtime"], "auto")
        self.assertFalse(c["auth"]["adopt_external_logins"])
        self.assertEqual(c["fallback_providers"], [])
        self.assertTrue(c["auxiliary"]["free_only"])
        self.assertFalse(c["memory"]["memory_enabled"])
        self.assertFalse(c["auxiliary"]["background_review"]["enabled"])
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"local"
            prepare(p,c,"local soul")
            local_ready(p,c,"local soul")
            self.assertEqual(stat.S_IMODE((p/"home"/".codex").stat().st_mode),0o700)
            atomic(p/".env","OPENAI_API_KEY=fixture")
            with self.assertRaises(ValueError): local_ready(p,c,"local soul")
            (p/".env").unlink()
            atomic(p/"home"/".codex"/"auth.json","fixture")
            with self.assertRaises(ValueError): local_ready(p,c,"local soul")
            (p/"home"/".codex"/"auth.json").unlink()
            (p/"auth.json").symlink_to(p/"config.yaml")
            with self.assertRaises(ValueError): local_ready(p,c,"local soul")
            (p/"auth.json").unlink()
            atomic(p/"config.yaml",json.dumps({**c,"fallback_providers":[{"provider":"anthropic"}]}))
            with self.assertRaises(ValueError): local_ready(p,c,"local soul")

    def test_credential_validation_and_ready(self):
        self.assertTrue(valid_values(values()))
        for key in KEYS:
            v=values(); v[key]=""; self.assertFalse(valid_values(v))
        v=values(); v[KEYS[0]]+="\nINJECT=true"; self.assertFalse(valid_values(v))
        v=values(); v[KEYS[2]]="*"; self.assertFalse(valid_values(v))
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"profile"; prepare(p,payload(),"test soul")
            atomic(p/".env",env_contents(values()))
            self.assertTrue(ready(p))
            self.assertEqual(stat.S_IMODE((p/".env").stat().st_mode),0o600)
            atomic(p/".env",env_contents(values())+"GATEWAY_ALLOW_ALL_USERS=true\n")
            self.assertFalse(ready(p))
            atomic(p/".env",env_contents(values())+"EXTRA_TOKEN=test\n")
            self.assertFalse(ready(p))

if __name__ == "__main__":
    unittest.main()
