"""Transparent estimates, never an invoice; unknown usage retains caller reservations."""

from urllib.parse import urlsplit


def token_rates(settings):
    if (urlsplit(settings.llm_base_url).hostname == "dashscope.aliyuncs.com"
            and settings.llm_model == "qwen3.8-flash"):
        return (0.8, 2.7, "aliyun-beijing-list-2026-11-04")
    # Existing acceptance allowance, explicitly NOT a provider's current tariff.
    return (3.0, 12.0, "conservative-acceptance-allowance")


def estimate_cny(settings, input_tokens, output_tokens):
    incoming, outgoing, _ = token_rates(settings)
    return round((input_tokens * incoming + output_tokens * outgoing) / 1_000_000, 8)
