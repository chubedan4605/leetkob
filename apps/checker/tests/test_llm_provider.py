from __future__ import annotations

import types as py_types

import pytest

from leetkob_checker.llm_provider import GeminiProvider
from leetkob_checker.schemas import ConstraintSpec


def test_gemini_provider_enforces_v1beta_for_system_instruction_and_json_schema(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """
    google-genai >=3 defaults to api_version='v1' for some keys (e.g., Vertex Express AQ.*),
    which rejects `system_instruction` and JSON mode with 400 INVALID_ARGUMENT.
    Verify both Client and GenerateContentConfig pin api_version='v1beta' (offline, no network).
    """
    captured: dict[str, object] = {}

    class FakeHttpOptions:
        def __init__(self, **kwargs):
            self.__dict__.update(kwargs)

    class FakeGenerateContentConfig:
        def __init__(self, **kwargs):
            self.__dict__.update(kwargs)

    class FakeModels:
        def generate_content(self, *, model, contents, config):
            captured["model"] = model
            captured["contents"] = contents
            captured["config"] = config
            return py_types.SimpleNamespace(
                text='{"results":[{"constraint":"C2","verdict":"pass","evidence":[],"reason":"ok"}]}',
                usage_metadata=py_types.SimpleNamespace(
                    prompt_token_count=1000,
                    candidates_token_count=100,
                ),
            )

    class FakeClient:
        def __init__(self, *, api_key, http_options=None):
            captured["client_api_key"] = api_key
            captured["client_http_options"] = http_options
            self.models = FakeModels()

    fake_types = py_types.SimpleNamespace(
        HttpOptions=FakeHttpOptions,
        GenerateContentConfig=FakeGenerateContentConfig,
    )
    fake_genai = py_types.SimpleNamespace(Client=FakeClient, types=fake_types)

    import sys

    fake_google = py_types.SimpleNamespace(genai=fake_genai)
    monkeypatch.setitem(sys.modules, "google", fake_google)
    monkeypatch.setitem(sys.modules, "google.genai", fake_genai)

    provider = GeminiProvider(model_name="gemini-3.1-flash-lite", api_key="test-dummy-key")
    raw_json, est_cost = provider.evaluate_semantic_constraints(
        statement_md="Sort using merge sort.",
        constraints=[ConstraintSpec(id="C2", description="Implement merge sort.", deduction=4.0)],
        sanitized_code="int main() { return 0; }\n",
        original_lines=["int main() { return 0; }"],
        timeout_seconds=15.0,
    )

    assert '"verdict":"pass"' in raw_json
    assert est_cost > 0
    assert captured["client_http_options"].api_version == "v1beta"
    assert captured["config"].http_options.api_version == "v1beta"
    assert captured["config"].http_options.timeout == 15000
    assert captured["config"].response_mime_type == "application/json"
