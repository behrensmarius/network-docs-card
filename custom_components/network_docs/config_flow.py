"""Config flow for Network Docs."""

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult

from .const import DOMAIN


class NetworkDocsConfigFlow(ConfigFlow, domain=DOMAIN):
    """Everything is edited in the panel, so setup is a single confirmation."""

    VERSION = 1

    async def async_step_user(self, user_input=None) -> ConfigFlowResult:
        if user_input is not None:
            return self.async_create_entry(title="Network Docs", data={})
        return self.async_show_form(step_id="user")
