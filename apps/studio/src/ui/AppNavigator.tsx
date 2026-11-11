// The user's app: a native stack with one route per screen the plugins registered
// (ctx.ui.screen(name, C, { title, header })). The shell owns the navigator; plugins only see
// useNavigation() / useParams() from @shapeshift/runtime, wired to this stack via ScreenHost.
//
// - 'home' always exists and is the first route; until a plugin registers it, it shows Onboarding.
// - Screens come and go with plugins. When one disappears (unloaded, rolled back) the stack drops
//   its routes. A hot swap keeps the screen registered, so the stack and its params stay put.
// - navigate(name): back to `name` if it is already on the stack, otherwise push it.
// - The header is plain native chrome (no Pebble styling): it belongs to the user's app.
import React, { useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator, type NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Navigation, Params, ScreenOptions } from '@shapeshift/runtime';
import { runtime, setAppEmpty, useStudio } from '../state';
import { color } from '../theme';
import { Onboarding } from './screens/Onboarding';

type Routes = Record<string, Params | undefined>;
const Stack = createNativeStackNavigator<Routes>();
const { ScreenHost, useScreens } = runtime;

const showsHeader = (name: string, options?: ScreenOptions) => options?.header ?? name !== 'home';

function PluginScreen({ route, navigation }: NativeStackScreenProps<Routes>) {
  const insets = useSafeAreaInsets();
  const appEmpty = useStudio((s) => s.appEmpty);
  const options = useScreens().find((s) => s.name === route.name)?.options;
  const nav = useMemo<Navigation>(
    () => ({
      navigate(name, params) {
        if (navigation.getState().routes.some((r) => r.name === name)) navigation.popTo(name, params);
        else navigation.push(name, params);
      },
      goBack: () => navigation.goBack(),
      canGoBack: () => navigation.canGoBack(),
    }),
    [navigation],
  );
  const isHome = route.name === 'home';
  // Without the native header the screen starts under the status bar. Onboarding handles its own
  // insets, the user's screens get the top inset like before.
  const top = showsHeader(route.name, options) || (isHome && appEmpty) ? 0 : insets.top;
  return (
    <View style={[styles.fill, { paddingTop: top }]}>
      <ScreenHost name={route.name} navigation={nav} params={route.params} fallback={isHome ? <Onboarding /> : null} />
    </View>
  );
}

// Memoized and subscribed to appEmpty only: re-rendering on every store update (each streamed
// word of a reply) gives every Stack.Screen new options, and React Navigation answers new options
// with an update from an effect. Under a fast stream those pile up until React stops with
// "Maximum update depth exceeded".
export const AppNavigator = React.memo(function AppNavigator() {
  const appEmpty = useStudio((s) => s.appEmpty);
  const screens = useScreens();
  const home = screens.find((s) => s.name === 'home');
  // The app is empty (onboarding shows) until a plugin registers the home screen.
  const hasHome = !!home;
  useEffect(() => setAppEmpty(!hasHome), [hasHome]);
  const routes = useMemo(
    () =>
      [{ name: 'home', options: home?.options }, ...screens.filter((s) => s.name !== 'home')].map((s) => ({
        name: s.name,
        options: {
          headerShown: showsHeader(s.name, s.options),
          title: s.options?.title ?? s.name,
          contentStyle: { backgroundColor: s.name === 'home' && appEmpty ? color.bg : '#FFFFFF' },
        },
      })),
    [screens, home, appEmpty],
  );
  return (
    <NavigationContainer>
      <Stack.Navigator initialRouteName="home">
        {routes.map((r) => (
          <Stack.Screen key={r.name} name={r.name} component={PluginScreen} options={r.options} />
        ))}
      </Stack.Navigator>
    </NavigationContainer>
  );
});

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
