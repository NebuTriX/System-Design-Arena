import '@/global.css';

import {
  Geist_400Regular,
  Geist_500Medium,
  Geist_600SemiBold,
} from '@expo-google-fonts/geist';
import { GeistMono_400Regular, GeistMono_500Medium } from '@expo-google-fonts/geist-mono';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import tokens from '@arena/config/tokens.json';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [loaded, error] = useFonts({
    Geist_400Regular,
    Geist_500Medium,
    Geist_600SemiBold,
    GeistMono_400Regular,
    GeistMono_500Medium,
  });

  useEffect(() => {
    if (loaded || error) SplashScreen.hideAsync();
  }, [loaded, error]);

  if (!loaded && !error) return null;

  return (
    <>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: tokens.color.bg },
          headerTintColor: tokens.color.text,
          headerTitleStyle: { fontFamily: 'Geist_600SemiBold' },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: tokens.color.bg },
        }}>
        <Stack.Screen name="index" options={{ title: 'Arena' }} />
        <Stack.Screen name="match/[id]" options={{ title: 'Quick Build' }} />
        <Stack.Screen name="blitz/[id]" options={{ title: 'Blitz' }} />
        <Stack.Screen name="result/[id]" options={{ title: 'Result' }} />
        <Stack.Screen name="daily" options={{ title: 'Daily Outage' }} />
        <Stack.Screen name="me" options={{ title: 'Your profile' }} />
        <Stack.Screen name="profile/[handle]" options={{ title: 'Profile' }} />
        <Stack.Screen name="leaderboard" options={{ title: 'Leaderboard' }} />
        <Stack.Screen name="friends" options={{ title: 'Friends' }} />
        <Stack.Screen name="clans" options={{ title: 'Clans' }} />
        <Stack.Screen name="clan/[tag]" options={{ title: 'Clan' }} />
        <Stack.Screen name="showdown" options={{ title: 'Weekly Showdown' }} />
        <Stack.Screen name="showdown/u/[player]" options={{ title: 'Rival' }} />
      </Stack>
    </>
  );
}
