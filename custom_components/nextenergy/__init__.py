"""The NextEnergy integration."""

from __future__ import annotations

import hashlib
from pathlib import Path

import aiohttp

from homeassistant.components.frontend import DATA_EXTRA_MODULE_URL, add_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_PASSWORD, CONF_USERNAME, Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.aiohttp_client import async_create_clientsession
from homeassistant.helpers.typing import ConfigType

from .api import NextEnergyClient
from .const import DOMAIN
from .coordinator import NextEnergyCoordinator

PLATFORMS: list[Platform] = [Platform.BINARY_SENSOR, Platform.SENSOR]

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

CARD_FILE = Path(__file__).parent / "frontend" / "nextenergy-price-card.js"
CARD_URL = f"/{DOMAIN}/nextenergy-price-card.js"

type NextEnergyConfigEntry = ConfigEntry[NextEnergyCoordinator]


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Serve the price card and load it in the frontend, so no dashboard resource is needed."""
    if hass.http is None or DATA_EXTRA_MODULE_URL not in hass.data:
        return True
    await hass.http.async_register_static_paths(
        [StaticPathConfig(CARD_URL, str(CARD_FILE), cache_headers=False)]
    )
    # A hash of the card's contents busts the browser cache whenever the card changes,
    # also for updates that keep the integration's version (such as a new commit).
    card_hash = await hass.async_add_executor_job(_file_hash, CARD_FILE)
    add_extra_js_url(hass, f"{CARD_URL}?v={card_hash}")
    return True


def _file_hash(path: Path) -> str:
    """Return a short hash of a file's contents."""
    return hashlib.sha256(path.read_bytes()).hexdigest()[:12]


async def async_setup_entry(hass: HomeAssistant, entry: NextEnergyConfigEntry) -> bool:
    """Set up NextEnergy from a config entry."""
    # The NextEnergy session lives in cookies, so it needs a cookie jar of its own.
    session = async_create_clientsession(hass, cookie_jar=aiohttp.CookieJar())
    client = NextEnergyClient(session, entry.data[CONF_USERNAME], entry.data[CONF_PASSWORD])
    coordinator = NextEnergyCoordinator(hass, entry, client)
    await coordinator.async_config_entry_first_refresh()
    entry.runtime_data = coordinator

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    entry.async_on_unload(entry.add_update_listener(_async_reload_entry))
    return True


async def async_unload_entry(hass: HomeAssistant, entry: NextEnergyConfigEntry) -> bool:
    """Unload a config entry."""
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)


async def _async_reload_entry(hass: HomeAssistant, entry: NextEnergyConfigEntry) -> None:
    """Reload after the options changed."""
    await hass.config_entries.async_reload(entry.entry_id)
