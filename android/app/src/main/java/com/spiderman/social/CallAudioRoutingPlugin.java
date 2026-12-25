package com.spiderman.social;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.List;

/**
 * Native Android VoIP audio routing plugin for Capacitor.
 * Uses AudioManager.MODE_IN_COMMUNICATION and modern API 31+ setCommunicationDevice(),
 * with a scoped fallback to legacy AudioManager methods only on Android 6-11 (API 23-30).
 */
@CapacitorPlugin(name = "CallAudioRouting")
public class CallAudioRoutingPlugin extends Plugin {
    private AudioManager audioManager;
    private Handler mainHandler;

    private boolean sessionActive = false;
    private boolean userWantsSpeaker = false;

    private int previousMode = AudioManager.MODE_NORMAL;
    private boolean previousSpeakerOn = false;
    private boolean scoStartedByPlugin = false;
    private AudioDeviceInfo previousCommunicationDevice = null;

    private AudioFocusRequest focusRequest = null;
    private AudioManager.OnAudioFocusChangeListener legacyFocusListener = null;
    private AudioDeviceCallback deviceCallback = null;
    private Object commDeviceListener = null;

    private AudioManager getAudioManager() {
        if (audioManager == null) {
            Context ctx = getContext();
            if (ctx != null) {
                audioManager = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            }
        }
        return audioManager;
    }

    private Handler getMainHandler() {
        if (mainHandler == null) {
            mainHandler = new Handler(Looper.getMainLooper());
        }
        return mainHandler;
    }

    private void runOnMain(Runnable task) {
        Handler handler = getMainHandler();
        if (Looper.myLooper() == Looper.getMainLooper()) {
            task.run();
        } else {
            handler.post(task);
        }
    }

    @PluginMethod
    public void startCallSession(PluginCall call) {
        runOnMain(() -> {
            AudioManager am = getAudioManager();
            if (am == null) {
                call.resolve(buildUnsupportedState("AudioManager unavailable"));
                return;
            }

            if (!sessionActive) {
                previousMode = am.getMode();
                previousSpeakerOn = getLegacySpeakerphoneOn(am);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    previousCommunicationDevice = am.getCommunicationDevice();
                } else {
                    previousCommunicationDevice = null;
                }
                sessionActive = true;
                userWantsSpeaker = false;
                requestCallAudioFocus(am);
                registerCallbacks(am);
            }

            try {
                am.setMode(AudioManager.MODE_IN_COMMUNICATION);
                applyRoute(am, userWantsSpeaker);
                call.resolve(buildRouteState(am));
            } catch (Exception e) {
                JSObject state = buildRouteState(am);
                state.put("error", e.getMessage() != null ? e.getMessage() : "Failed to initialize call audio");
                call.resolve(state);
            }
        });
    }

    @PluginMethod
    public void setSpeakerEnabled(PluginCall call) {
        final boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        runOnMain(() -> {
            AudioManager am = getAudioManager();
            if (am == null) {
                call.resolve(buildUnsupportedState("AudioManager unavailable"));
                return;
            }

            if (!sessionActive) {
                previousMode = am.getMode();
                previousSpeakerOn = getLegacySpeakerphoneOn(am);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    previousCommunicationDevice = am.getCommunicationDevice();
                } else {
                    previousCommunicationDevice = null;
                }
                sessionActive = true;
                requestCallAudioFocus(am);
                registerCallbacks(am);
            }

            userWantsSpeaker = enabled;
            try {
                if (am.getMode() != AudioManager.MODE_IN_COMMUNICATION) {
                    am.setMode(AudioManager.MODE_IN_COMMUNICATION);
                }
                boolean applied = applyRoute(am, enabled);
                JSObject state = buildRouteState(am);
                state.put("applied", applied);
                notifyRouteChanged(state);
                call.resolve(state);
            } catch (Exception e) {
                JSObject state = buildRouteState(am);
                state.put("applied", false);
                state.put("error", e.getMessage() != null ? e.getMessage() : "Failed to switch audio route");
                call.resolve(state);
            }
        });
    }

    @PluginMethod
    public void getAudioRouteState(PluginCall call) {
        runOnMain(() -> {
            AudioManager am = getAudioManager();
            if (am == null) {
                call.resolve(buildUnsupportedState("AudioManager unavailable"));
                return;
            }
            call.resolve(buildRouteState(am));
        });
    }

    @PluginMethod
    public void endCallSession(PluginCall call) {
        runOnMain(() -> {
            restoreSession();
            JSObject res = new JSObject();
            res.put("supported", getAudioManager() != null);
            res.put("restored", true);
            call.resolve(res);
        });
    }

    @Override
    protected void handleOnDestroy() {
        restoreSession();
        super.handleOnDestroy();
    }

    private void restoreSession() {
        AudioManager am = getAudioManager();
        unregisterCallbacks(am);

        if (am != null && sessionActive) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    am.clearCommunicationDevice();
                    if (previousCommunicationDevice != null && isCommunicationDeviceAvailable(am, previousCommunicationDevice)) {
                        am.setCommunicationDevice(previousCommunicationDevice);
                    }
                } else {
                    stopLegacyBluetoothSco(am);
                    setLegacySpeakerphoneOn(am, previousSpeakerOn);
                }
            } catch (Exception ignored) {
                // Best-effort route restoration
            }

            try {
                am.setMode(previousMode);
            } catch (Exception ignored) {
                // Best-effort mode restoration
            }

            abandonCallAudioFocus(am);
        }

        previousCommunicationDevice = null;
        scoStartedByPlugin = false;
        userWantsSpeaker = false;
        sessionActive = false;
    }

    private boolean applyRoute(AudioManager am, boolean speakerOn) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return applyRouteModern(am, speakerOn);
        }
        return applyRouteLegacy(am, speakerOn);
    }

    private boolean applyRouteModern(AudioManager am, boolean speakerOn) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return false;
        List<AudioDeviceInfo> devices = am.getAvailableCommunicationDevices();
        if (speakerOn) {
            AudioDeviceInfo speaker = findDeviceByTypes(devices, new int[] { AudioDeviceInfo.TYPE_BUILTIN_SPEAKER });
            if (speaker != null) {
                return am.setCommunicationDevice(speaker);
            }
            return false;
        }

        // Speaker OFF: prefer connected Bluetooth headset, then wired/USB headset, then earpiece.
        AudioDeviceInfo bluetooth = findBluetoothCommunicationDevice(devices);
        if (bluetooth != null) {
            return am.setCommunicationDevice(bluetooth);
        }

        AudioDeviceInfo wired = findWiredCommunicationDevice(devices);
        if (wired != null) {
            return am.setCommunicationDevice(wired);
        }

        AudioDeviceInfo earpiece = findDeviceByTypes(devices, new int[] { AudioDeviceInfo.TYPE_BUILTIN_EARPIECE });
        if (earpiece != null) {
            return am.setCommunicationDevice(earpiece);
        }

        am.clearCommunicationDevice();
        return true;
    }

    @SuppressWarnings("deprecation")
    private boolean applyRouteLegacy(AudioManager am, boolean speakerOn) {
        if (speakerOn) {
            stopLegacyBluetoothSco(am);
            am.setSpeakerphoneOn(true);
            return am.isSpeakerphoneOn();
        }

        am.setSpeakerphoneOn(false);
        boolean hasWired = hasOutputDeviceLegacy(am, true, false);
        boolean hasBluetooth = hasOutputDeviceLegacy(am, false, true);
        if (hasBluetooth && !hasWired) {
            try {
                am.startBluetoothSco();
                am.setBluetoothScoOn(true);
                scoStartedByPlugin = true;
            } catch (Exception ignored) {
                scoStartedByPlugin = false;
            }
        } else {
            stopLegacyBluetoothSco(am);
        }
        return !am.isSpeakerphoneOn();
    }

    @SuppressWarnings("deprecation")
    private void stopLegacyBluetoothSco(AudioManager am) {
        if (scoStartedByPlugin) {
            try {
                am.setBluetoothScoOn(false);
                am.stopBluetoothSco();
            } catch (Exception ignored) {
                // Ignore SCO cleanup failures
            }
            scoStartedByPlugin = false;
        }
    }

    @SuppressWarnings("deprecation")
    private boolean getLegacySpeakerphoneOn(AudioManager am) {
        try {
            return am.isSpeakerphoneOn();
        } catch (Exception e) {
            return false;
        }
    }

    @SuppressWarnings("deprecation")
    private void setLegacySpeakerphoneOn(AudioManager am, boolean on) {
        try {
            am.setSpeakerphoneOn(on);
        } catch (Exception ignored) {
            // Ignore legacy restore failures
        }
    }

    private void requestCallAudioFocus(AudioManager am) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build();
                focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                    .setAudioAttributes(attrs)
                    .setAcceptsDelayedFocusGain(false)
                    .setOnAudioFocusChangeListener(focusChange -> {
                        // Keep call session alive; system manages interruption cues
                    })
                    .build();
                am.requestAudioFocus(focusRequest);
            } else {
                requestLegacyAudioFocus(am);
            }
        } catch (Exception ignored) {
            // Best-effort focus request
        }
    }

    @SuppressWarnings("deprecation")
    private void requestLegacyAudioFocus(AudioManager am) {
        legacyFocusListener = focusChange -> {};
        am.requestAudioFocus(legacyFocusListener, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT);
    }

    private void abandonCallAudioFocus(AudioManager am) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (focusRequest != null) {
                    am.abandonAudioFocusRequest(focusRequest);
                    focusRequest = null;
                }
            } else {
                abandonLegacyAudioFocus(am);
            }
        } catch (Exception ignored) {
            // Ignore focus release errors
        }
    }

    @SuppressWarnings("deprecation")
    private void abandonLegacyAudioFocus(AudioManager am) {
        if (legacyFocusListener != null) {
            am.abandonAudioFocus(legacyFocusListener);
            legacyFocusListener = null;
        }
    }

    private void registerCallbacks(AudioManager am) {
        if (deviceCallback == null) {
            deviceCallback = new AudioDeviceCallback() {
                @Override
                public void onAudioDevicesAdded(AudioDeviceInfo[] addedDevices) {
                    if (!sessionActive) return;
                    if (!userWantsSpeaker) {
                        applyRoute(am, false);
                    }
                    notifyRouteChanged(buildRouteState(am));
                }

                @Override
                public void onAudioDevicesRemoved(AudioDeviceInfo[] removedDevices) {
                    if (!sessionActive) return;
                    if (!userWantsSpeaker) {
                        applyRoute(am, false);
                    }
                    notifyRouteChanged(buildRouteState(am));
                }
            };
            am.registerAudioDeviceCallback(deviceCallback, getMainHandler());
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && commDeviceListener == null) {
            AudioManager.OnCommunicationDeviceChangedListener listener = device -> {
                if (!sessionActive) return;
                notifyRouteChanged(buildRouteState(am));
            };
            commDeviceListener = listener;
            am.addOnCommunicationDeviceChangedListener(getMainHandler()::post, listener);
        }
    }

    private void unregisterCallbacks(AudioManager am) {
        if (am != null) {
            if (deviceCallback != null) {
                try {
                    am.unregisterAudioDeviceCallback(deviceCallback);
                } catch (Exception ignored) {
                    // Ignore
                }
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && commDeviceListener != null) {
                try {
                    am.removeOnCommunicationDeviceChangedListener(
                        (AudioManager.OnCommunicationDeviceChangedListener) commDeviceListener
                    );
                } catch (Exception ignored) {
                    // Ignore
                }
            }
        }
        deviceCallback = null;
        commDeviceListener = null;
    }

    private void notifyRouteChanged(JSObject state) {
        notifyListeners("routeChanged", state);
    }

    private JSObject buildUnsupportedState(String reason) {
        JSObject obj = new JSObject();
        obj.put("supported", false);
        obj.put("speakerOn", false);
        obj.put("routeType", "unknown");
        obj.put("routeLabel", "Default");
        obj.put("hasSpeaker", false);
        obj.put("hasEarpiece", false);
        obj.put("hasWiredHeadset", false);
        obj.put("hasBluetooth", false);
        obj.put("error", reason);
        return obj;
    }

    private JSObject buildRouteState(AudioManager am) {
        JSObject obj = new JSObject();
        obj.put("supported", true);

        boolean hasSpeaker = false;
        boolean hasEarpiece = false;
        boolean hasWired = false;
        boolean hasBluetooth = false;
        boolean speakerOn = false;
        String routeType = "earpiece";
        String routeLabel = "Earpiece";

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            List<AudioDeviceInfo> devices = am.getAvailableCommunicationDevices();
            hasSpeaker = findDeviceByTypes(devices, new int[] { AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }) != null;
            hasEarpiece = findDeviceByTypes(devices, new int[] { AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }) != null;
            hasWired = findWiredCommunicationDevice(devices) != null;
            hasBluetooth = findBluetoothCommunicationDevice(devices) != null;

            AudioDeviceInfo active = am.getCommunicationDevice();
            if (active != null) {
                int type = active.getType();
                if (type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                    speakerOn = true;
                    routeType = "speaker";
                    routeLabel = "Speaker";
                } else if (isBluetoothType(type)) {
                    speakerOn = false;
                    routeType = "bluetooth";
                    routeLabel = "Bluetooth";
                } else if (isWiredType(type)) {
                    speakerOn = false;
                    routeType = "wired";
                    routeLabel = "Headset";
                } else if (type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) {
                    speakerOn = false;
                    routeType = "earpiece";
                    routeLabel = "Earpiece";
                } else {
                    speakerOn = false;
                    routeType = "default";
                    routeLabel = "Default";
                }
            } else {
                speakerOn = false;
                if (hasBluetooth) {
                    routeType = "bluetooth";
                    routeLabel = "Bluetooth";
                } else if (hasWired) {
                    routeType = "wired";
                    routeLabel = "Headset";
                } else if (hasEarpiece) {
                    routeType = "earpiece";
                    routeLabel = "Earpiece";
                } else if (hasSpeaker) {
                    speakerOn = true;
                    routeType = "speaker";
                    routeLabel = "Speaker";
                } else {
                    routeType = "default";
                    routeLabel = "Default";
                }
            }
        } else {
            hasSpeaker = hasOutputDeviceLegacy(am, false, false);
            hasWired = hasOutputDeviceLegacy(am, true, false);
            hasBluetooth = hasOutputDeviceLegacy(am, false, true);
            hasEarpiece = hasEarpieceLegacy(am);
            speakerOn = getLegacySpeakerphoneOn(am);

            if (speakerOn) {
                routeType = "speaker";
                routeLabel = "Speaker";
            } else if (hasBluetooth && isLegacyBluetoothScoOn(am)) {
                routeType = "bluetooth";
                routeLabel = "Bluetooth";
            } else if (hasWired) {
                routeType = "wired";
                routeLabel = "Headset";
            } else if (hasEarpiece) {
                routeType = "earpiece";
                routeLabel = "Earpiece";
            } else {
                routeType = "default";
                routeLabel = "Default";
            }
        }

        obj.put("speakerOn", speakerOn);
        obj.put("routeType", routeType);
        obj.put("routeLabel", routeLabel);
        obj.put("hasSpeaker", hasSpeaker);
        obj.put("hasEarpiece", hasEarpiece);
        obj.put("hasWiredHeadset", hasWired);
        obj.put("hasBluetooth", hasBluetooth);
        return obj;
    }

    @SuppressWarnings("deprecation")
    private boolean isLegacyBluetoothScoOn(AudioManager am) {
        try {
            return am.isBluetoothScoOn();
        } catch (Exception e) {
            return false;
        }
    }

    private boolean isCommunicationDeviceAvailable(AudioManager am, AudioDeviceInfo target) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return false;
        for (AudioDeviceInfo info : am.getAvailableCommunicationDevices()) {
            if (info.getId() == target.getId()) {
                return true;
            }
        }
        return false;
    }

    private AudioDeviceInfo findBluetoothCommunicationDevice(List<AudioDeviceInfo> devices) {
        for (AudioDeviceInfo info : devices) {
            if (isBluetoothType(info.getType())) return info;
        }
        return null;
    }

    private AudioDeviceInfo findWiredCommunicationDevice(List<AudioDeviceInfo> devices) {
        for (AudioDeviceInfo info : devices) {
            if (isWiredType(info.getType())) return info;
        }
        return null;
    }

    private AudioDeviceInfo findDeviceByTypes(List<AudioDeviceInfo> devices, int[] types) {
        for (int target : types) {
            for (AudioDeviceInfo info : devices) {
                if (info.getType() == target) return info;
            }
        }
        return null;
    }

    private boolean isBluetoothType(int type) {
        if (type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) {
            return true;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && type == AudioDeviceInfo.TYPE_HEARING_AID) {
            return true;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return type == AudioDeviceInfo.TYPE_BLE_HEADSET
                || type == AudioDeviceInfo.TYPE_BLE_SPEAKER;
        }
        return false;
    }

    private boolean isWiredType(int type) {
        if (type == AudioDeviceInfo.TYPE_WIRED_HEADSET
            || type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
            || type == AudioDeviceInfo.TYPE_USB_DEVICE) {
            return true;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return type == AudioDeviceInfo.TYPE_USB_HEADSET;
        }
        return false;
    }

    private boolean hasOutputDeviceLegacy(AudioManager am, boolean checkWired, boolean checkBluetooth) {
        AudioDeviceInfo[] outputs = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
        for (AudioDeviceInfo info : outputs) {
            int type = info.getType();
            if (checkWired && isWiredType(type)) return true;
            if (checkBluetooth && isBluetoothType(type)) return true;
            if (!checkWired && !checkBluetooth && type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) return true;
        }
        return false;
    }

    private boolean hasEarpieceLegacy(AudioManager am) {
        AudioDeviceInfo[] outputs = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
        for (AudioDeviceInfo info : outputs) {
            if (info.getType() == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) return true;
        }
        return false;
    }
}
