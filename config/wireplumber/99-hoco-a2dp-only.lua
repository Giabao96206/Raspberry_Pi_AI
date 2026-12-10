-- Keep Bluetooth speakers on the stable stereo A2DP profile.
--
-- Raspberry Pi OS currently auto-connects hfp_hf and hsp_hs in addition to
-- a2dp_sink. HOCO HC22 repeatedly rejects the hands-free voice transport,
-- causing an audible reconnect beep even though the A2DP control connection
-- remains paired. The chatbot uses a separate microphone, so headset voice
-- profiles are not needed.

bluez_monitor.properties["bluez5.headset-roles"] = "[]"
bluez_monitor.properties["bluez5.hfphsp-backend"] = "none"

table.insert(bluez_monitor.rules, {
  matches = {
    {
      { "device.name", "equals", "bluez_card.41_42_0D_E8_FF_C4" },
    },
  },
  apply_properties = {
    ["bluez5.auto-connect"] = "[ a2dp_sink ]",
    ["device.profile"] = "a2dp-sink",
  },
})
