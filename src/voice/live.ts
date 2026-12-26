import type { Call, CallOptions } from "@/voice/call";
import { CallFailed } from "@/voice/medispeak";

/**
 * Talks to one speech-to-speech model over WebRTC. Medispeak opens the call;
 * after that, sound and events go straight between the browser and the provider.
 */
export async function openLive({
  settings: { speaks, voice },
  medispeak,
  microphone,
  brief,
  onEvent,
  onLost,
  signal,
}: CallOptions): Promise<Call> {
  const peer = new RTCPeerConnection();
  const speaker = new Audio();
  speaker.autoplay = true;
  let closed = false;

  const close = () => {
    if (closed) return;
    closed = true;
    peer.close();
    speaker.srcObject = null;
  };
  signal.addEventListener("abort", close);

  const lost = () => {
    if (closed) return;
    close();
    onLost("failed");
  };

  try {
    peer.ontrack = ({ streams }) => {
      speaker.srcObject = streams[0];
    };
    const channel = peer.createDataChannel("oai-events");
    channel.onmessage = ({ data }) => {
      if (!closed) onEvent(JSON.parse(data));
    };
    const opened = new Promise<void>((resolve, reject) => {
      channel.onopen = () => resolve();
      channel.onclose = () => {
        reject(new CallFailed("failed"));
        lost();
      };
      peer.onconnectionstatechange = () => {
        if (peer.connectionState !== "failed") return;
        reject(new CallFailed("failed"));
        lost();
      };
    });
    // Handled below; this only keeps an early failure from being "unhandled".
    opened.catch(() => {});

    peer.addTrack(microphone.getAudioTracks()[0], microphone);
    await peer.setLocalDescription();
    const sdp = await medispeak.open(
      {
        ...brief,
        sdp: peer.localDescription!.sdp,
        voice: voice ?? undefined,
        output: speaks ? "audio" : "text",
      },
      signal,
    );
    signal.throwIfAborted();
    await peer.setRemoteDescription({ type: "answer", sdp });
    await opened;

    return {
      send: (event) => {
        if (channel.readyState === "open") channel.send(JSON.stringify(event));
      },
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
