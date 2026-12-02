import json
import re
from collections.abc import AsyncGenerator
from typing import Any

import httpx

from backend.config import get_settings

settings = get_settings()


class LLMServiceError(RuntimeError):
    pass


def _strip_think_tags(text: str) -> str:
    cleaned = re.sub(r"<think>.*?</think>", "", text, flags=re.DOTALL)
    if "</think>" in cleaned:
        cleaned = cleaned.split("</think>", 1)[1]
    return cleaned.strip()


def _extract_json_block(raw: str) -> Any:
    cleaned = _strip_think_tags(raw).strip()
    fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned)
    if fence_match:
        cleaned = fence_match.group(1).strip()
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        obj_match = re.search(r"(\{[\s\S]*\}|\[[\s\S]*\])", cleaned)
        if obj_match:
            return json.loads(obj_match.group(1))
        raise


class ThinkStreamSplitter:
    """Splits streamed tokens into ('thinking', delta) and ('token', delta) handling <think> tags."""

    def __init__(self) -> None:
        self.in_think = False
        self.buffer = ""

    def feed(self, chunk: str) -> list[tuple[str, str]]:
        self.buffer += chunk
        events: list[tuple[str, str]] = []

        while self.buffer:
            if self.in_think:
                end_idx = self.buffer.find("</think>")
                if end_idx != -1:
                    if end_idx > 0:
                        events.append(("thinking", self.buffer[:end_idx]))
                    self.buffer = self.buffer[end_idx + len("</think>") :]
                    self.in_think = False
                    continue
                # Hold back partial closing tag suffix
                safe_len = self._safe_prefix_len(self.buffer, "</think>")
                if safe_len > 0:
                    events.append(("thinking", self.buffer[:safe_len]))
                    self.buffer = self.buffer[safe_len:]
                break
            else:
                start_idx = self.buffer.find("<think>")
                if start_idx != -1:
                    if start_idx > 0:
                        events.append(("token", self.buffer[:start_idx]))
                    self.buffer = self.buffer[start_idx + len("<think>") :]
                    self.in_think = True
                    continue
                safe_len = self._safe_prefix_len(self.buffer, "<think>")
                if safe_len > 0:
                    events.append(("token", self.buffer[:safe_len]))
                    self.buffer = self.buffer[safe_len:]
                break

        return events

    def flush(self) -> list[tuple[str, str]]:
        if not self.buffer:
            return []
        kind = "thinking" if self.in_think else "token"
        out = [(kind, self.buffer)]
        self.buffer = ""
        return out

    @staticmethod
    def _safe_prefix_len(buf: str, tag: str) -> int:
        max_check = min(len(buf), len(tag) - 1)
        for overlap in range(max_check, 0, -1):
            if buf.endswith(tag[:overlap]):
                return len(buf) - overlap
        return len(buf)


class LLMClient:
    def __init__(self) -> None:
        self.settings = get_settings()

    async def check_health(self) -> dict[str, Any]:
        if self.settings.llm_provider == "openai_compatible":
            return {
                "provider": "openai_compatible",
                "reachable": bool(self.settings.openai_api_key),
                "chat_model": self.settings.chat_model,
                "embed_model": self.settings.embed_model,
                "available_models": [self.settings.chat_model, self.settings.embed_model],
            }

        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.get(f"{self.settings.ollama_base_url}/api/tags")
                resp.raise_for_status()
                data = resp.json()
                models = [m.get("name", "") for m in data.get("models", [])]
                return {
                    "provider": "ollama",
                    "reachable": True,
                    "chat_model": self.settings.chat_model,
                    "embed_model": self.settings.embed_model,
                    "available_models": models,
                }
        except Exception as exc:
            return {
                "provider": "ollama",
                "reachable": False,
                "chat_model": self.settings.chat_model,
                "embed_model": self.settings.embed_model,
                "available_models": [],
                "error": str(exc),
            }

    async def embed_texts(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []

        if self.settings.llm_provider == "openai_compatible":
            api_key = self.settings.embed_api_key or self.settings.openai_api_key
            base_url = (self.settings.embed_base_url or self.settings.openai_base_url).rstrip("/")

            if base_url == "https://generativelanguage.googleapis.com/v1beta/openai":
                model = self.settings.embed_model
                vectors = []

                async with httpx.AsyncClient(timeout=60.0) as client:
                    for i in range(0, len(texts), 16):
                        response = await client.post(
                            f"https://generativelanguage.googleapis.com/v1beta/models/{model}:batchEmbedContents",
                            headers={"x-goog-api-key": api_key},
                            json={
                                "requests": [
                                    {
                                        "model": f"models/{model}",
                                        "content": {"parts": [{"text": t}]},
                                        "outputDimensionality": self.settings.embed_dimensions
                                    }
                                    for t in texts[i:i + 16]
                                ]
                            }
                        )
                        response.raise_for_status()

                        for item in response.json()["embeddings"]:
                            v = item["values"]
                            norm = sum(x*x for x in v)**0.5 or 1
                            vectors.append([x/norm for x in v])

                return vectors

            headers = {"Authorization": f"Bearer {api_key}"}
            async with httpx.AsyncClient(timeout=60.0) as client:
                resp = await client.post(
                    f"{base_url}/embeddings",
                    headers=headers,
                    json={"model": self.settings.embed_model, "input": texts},
                )
                resp.raise_for_status()
                items = resp.json()["data"]
                return [item["embedding"] for item in sorted(items, key=lambda x: x["index"])]

        embeddings: list[list[float]] = []
        batch_size = 16
        async with httpx.AsyncClient(timeout=120.0) as client:
            for i in range(0, len(texts), batch_size):
                batch = texts[i : i + batch_size]
                resp = await client.post(
                    f"{self.settings.ollama_base_url}/api/embed",
                    json={"model": self.settings.embed_model, "input": batch, "keep_alive": "30m"},
                )
                resp.raise_for_status()
                payload = resp.json()
                batch_embs = payload.get("embeddings")
                if not batch_embs:
                    raise LLMServiceError(f"Unexpected embedding response: {payload}")
                embeddings.extend(batch_embs)
        return embeddings

    async def chat_complete(
        self,
        messages: list[dict[str, str]],
        temperature: float = 0.2,
        max_tokens: int = 1024,
        think: bool = False,
        json_mode: bool = False,
    ) -> str:
        if self.settings.llm_provider == "openai_compatible":
            headers = {"Authorization": f"Bearer {self.settings.openai_api_key}"}
            payload: dict[str, Any] = {
                "model": self.settings.chat_model,
                "messages": messages,
                "temperature": temperature,
                "max_tokens": max_tokens,
            }
            if json_mode:
                payload["response_format"] = {"type": "json_object"}
            async with httpx.AsyncClient(timeout=120.0) as client:
                resp = await client.post(
                    f"{self.settings.openai_base_url.rstrip('/')}/chat/completions",
                    headers=headers,
                    json=payload,
                )
                resp.raise_for_status()
                return resp.json()["choices"][0]["message"]["content"]

        ollama_payload: dict[str, Any] = {
            "model": self.settings.chat_model,
            "messages": messages,
            "stream": False,
            "keep_alive": "30m",
            "options": {"temperature": temperature, "num_predict": max_tokens},
        }
        if "qwen3" in self.settings.chat_model.lower():
            ollama_payload["think"] = think
        if json_mode:
            ollama_payload["format"] = "json"

        async with httpx.AsyncClient(timeout=180.0) as client:
            resp = await client.post(
                f"{self.settings.ollama_base_url}/api/chat",
                json=ollama_payload,
            )
            resp.raise_for_status()
            content = resp.json().get("message", {}).get("content", "")
            return _strip_think_tags(content)

    async def chat_json(
        self,
        messages: list[dict[str, str]],
        temperature: float = 0.1,
        max_tokens: int = 1024,
    ) -> Any:
        raw = await self.chat_complete(
            messages=messages,
            temperature=temperature,
            max_tokens=max_tokens,
            think=False,
            json_mode=True,
        )
        return _extract_json_block(raw)

    async def chat_stream(
        self,
        messages: list[dict[str, str]],
        temperature: float = 0.25,
        max_tokens: int = 750,
        think: bool = True,
    ) -> AsyncGenerator[tuple[str, str], None]:
        if self.settings.llm_provider == "openai_compatible":
            headers = {"Authorization": f"Bearer {self.settings.openai_api_key}"}
            splitter = ThinkStreamSplitter()
            async with httpx.AsyncClient(timeout=180.0) as client:
                async with client.stream(
                    "POST",
                    f"{self.settings.openai_base_url.rstrip('/')}/chat/completions",
                    headers=headers,
                    json={
                        "model": self.settings.chat_model,
                        "messages": messages,
                        "temperature": temperature,
                        "max_tokens": max_tokens,
                        "stream": True,
                    },
                ) as resp:
                    resp.raise_for_status()
                    async for line in resp.aiter_lines():
                        if not line.startswith("data: "):
                            continue
                        data_str = line[6:].strip()
                        if data_str == "[DONE]":
                            break
                        chunk = json.loads(data_str)
                        delta = chunk["choices"][0]["delta"].get("content") or ""
                        if delta:
                            for ev in splitter.feed(delta):
                                yield ev
            for ev in splitter.flush():
                yield ev
            return

        ollama_stream_payload: dict[str, Any] = {
            "model": self.settings.chat_model,
            "messages": messages,
            "stream": True,
            "keep_alive": "30m",
            "options": {"temperature": temperature, "num_predict": max_tokens},
        }
        if "qwen3" in self.settings.chat_model.lower():
            ollama_stream_payload["think"] = think

        splitter = ThinkStreamSplitter()
        async with httpx.AsyncClient(timeout=httpx.Timeout(connect=10.0, read=180.0, write=30.0, pool=30.0)) as client:
            async with client.stream(
                "POST",
                f"{self.settings.ollama_base_url}/api/chat",
                json=ollama_stream_payload,
            ) as resp:
                resp.raise_for_status()
                async for line in resp.aiter_lines():
                    if not line:
                        continue
                    data = json.loads(line)
                    msg = data.get("message") or {}
                    thinking_delta = msg.get("thinking") or ""
                    if thinking_delta:
                        yield ("thinking", thinking_delta)
                    content_delta = msg.get("content") or ""
                    if content_delta:
                        for ev in splitter.feed(content_delta):
                            yield ev
                    if data.get("done"):
                        break
        for ev in splitter.flush():
            yield ev


llm_client = LLMClient()