import { createClient, type Interceptor } from '@connectrpc/connect';
import { createConnectTransport } from '@connectrpc/connect-web';
import { MatchService, PreviewService } from '@arena/core';
import { Platform } from 'react-native';

// A device cannot reach the dev machine through localhost; the Android emulator maps it to 10.0.2.2.
// Set EXPO_PUBLIC_API_URL to the machine's LAN address for a physical device.
const baseUrl =
  process.env.EXPO_PUBLIC_API_URL ??
  (Platform.OS === 'android' ? 'http://10.0.2.2:8080' : 'http://localhost:8080');

// Stand-in identity until Cognito: one random id per app launch, sent as X-Player-Id.
const playerId = `mobile-${Math.random().toString(36).slice(2, 10)}`;

const identify: Interceptor = (next) => (req) => {
  req.header.set('X-Player-Id', playerId);
  return next(req);
};

const transport = createConnectTransport({ baseUrl, useBinaryFormat: false, interceptors: [identify] });

export const matches = createClient(MatchService, transport);
export const previews = createClient(PreviewService, transport);
