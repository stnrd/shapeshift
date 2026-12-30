// The user's app: a native stack with one route per screen the plugins registered
// (ctx.ui.screen(name, C, { title, header })). The shell owns the navigator; plugins only see
// useNavigation() / useParams() from @shapeshift/runtime, wired to this stack via ScreenHost.
//
// - 'home' always exists and is the first route; until a plugin registers it, it shows EmptyHome (the Studio's onboarding).
// - Screens come and go with plugins. When one disappears (unloaded, rolled back) the stack drops
//   its routes. A hot swap keeps the screen registered, so the stack and its params stay put.
// - navigate(name): back to `name` if it is already on the stack, otherwise push it.
// - The header is plain native chrome (no Pebble styling): it belongs to the user's app.
// - Screens without a header (home, by default) are edge to edge: the plugin's own view runs up
//   behind the status bar / Dynamic Island, so its colour goes straight through to the top of the
//   phone whatever it is. The plugin keeps its content clear of the status bar with
//   useSafeAreaInsets() (top is 0 under a header).
// - Shared by the Studio and an exported app, so it imports no Studio state:
//   the runtime and the Studio's empty-app behaviour (onboarding on 'home') come in as props.
// - A screen's `background` option is painted in the header and under the screen. The status bar
//   text and header tint follow it (light on dark backgrounds).
import React, { createContext, useContext, useEffect, useMemo, type ComponentType } from 'react';
import { StyleSheet, View } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator, type NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NavigationState, PartialState } from '@react-navigation/native';
import type { Core, Navigation, Params, ScreenOptions } from '@shapeshift/runtime/core';
import { isDark } from './contrast';
import { KERNEL_BG } from './palette';

type Routes = Record<string, Params | undefined>;
const Stack = createNativeStackNavigator<Routes>();

export interface AppNavigatorProps {
  /** The runtime the plugins run in (the Studio's, or an exported app's core). */
  runtime: Pick<Core, 'ScreenHost' | 'useScreens'>;
  /** Shown on 'home' until a plugin registers it (the Studio's onboarding). */
  EmptyHome?: ComponentType;
  /** Whether 'home' shows EmptyHome: it then gets the shell's colour. */
  appEmpty?: boolean;
  /** Called with true while no plugin registers 'home', false once one does. */
  onEmptyChange?: (empty: boolean) => void;
  /**
   * The stack as it was before a remount (the chrome crashed, or a new version replaced it): the
   * user comes back on the same screen. Screen state itself is lost; what matters is in useData.
   */
  initialState?: unknown;
  /** Every navigation: the shell keeps it for that remount. */
  onStateChange?: (state: unknown) => void;
}

const Shared = createContext<Omit<AppNavigatorProps, 'onEmptyChange'> | null>(null);

const showsHeader = (name: string, options?: ScreenOptions) => options?.header ?? name !== 'home';

const backgroundOf = (name: string, options: ScreenOptions | undefined, appEmpty: boolean) =>
  name === 'home' && appEmpty ? KERNEL_BG : (options?.background ?? '#FFFFFF');

function PluginScreen({ route, navigation }: NativeStackScreenProps<Routes>) {
  const insets = useSafeAreaInsets();
  const { runtime, EmptyHome, appEmpty = false } = useContext(Shared)!;
  const { ScreenHost, useScreens } = runtime;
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
  // Without the native header the screen starts under the status bar, and stays there: padding it
  // here left a strip above the plugin's view in the shell's colour, not the plugin's. Onboarding
  // handles its own insets, plugins pad by useSafeAreaInsets().
  const header = showsHeader(route.name, options);
  const { top, right, bottom, left } = insets;
  const screenInsets = useMemo(() => ({ top: header ? 0 : top, right, bottom, left }), [header, top, right, bottom, left]);
  return (
    <View style={[styles.fill, { backgroundColor: backgroundOf(route.name, options, appEmpty) }]}>
      <ScreenHost name={route.name} navigation={nav} params={route.params} insets={screenInsets} fallback={isHome && EmptyHome ? <EmptyHome /> : null} />
    </View>
  );
}

// Memoized, so pass stable props: re-rendering on every Studio store update (each streamed word of
// a reply) gives every Stack.Screen new options, and React Navigation answers new options with an
// update from an effect. Under a fast stream those pile up until React stops with "Maximum update
// depth exceeded".
export const AppNavigator = React.memo(function AppNavigator({ runtime, EmptyHome, appEmpty = false, onEmptyChange, initialState, onStateChange }: AppNavigatorProps) {
  const screens = runtime.useScreens();
  const home = screens.find((s) => s.name === 'home');
  // The app is empty (the Studio shows onboarding) until a plugin registers the home screen.
  const hasHome = !!home;
  useEffect(() => onEmptyChange?.(!hasHome), [hasHome, onEmptyChange]);
  const shared = useMemo(() => ({ runtime, EmptyHome, appEmpty }), [runtime, EmptyHome, appEmpty]);
  const routes = useMemo(
    () =>
      [{ name: 'home', options: home?.options }, ...screens.filter((s) => s.name !== 'home')].map((s) => ({
        name: s.name,
        options: screenOptions(s.name, s.options, appEmpty),
      })),
    [screens, home, appEmpty],
  );
  return (
    <Shared.Provider value={shared}>
      <NavigationContainer
        initialState={initialState as PartialState<NavigationState> | NavigationState | undefined}
        onStateChange={(state) => onStateChange?.(state)}>
        <Stack.Navigator initialRouteName="home">
          {routes.map((r) => (
            <Stack.Screen key={r.name} name={r.name} component={PluginScreen} options={r.options} />
          ))}
        </Stack.Navigator>
      </NavigationContainer>
    </Shared.Provider>
  );
});

function screenOptions(name: string, options: ScreenOptions | undefined, appEmpty: boolean) {
  const background = backgroundOf(name, options, appEmpty);
  const dark = isDark(background);
  return {
    headerShown: showsHeader(name, options),
    title: options?.title ?? name,
    contentStyle: { backgroundColor: background },
    headerStyle: { backgroundColor: background },
    // Undefined keeps the system default (dark title, blue back button) on light backgrounds.
    headerTintColor: dark ? '#FFFFFF' : undefined,
    statusBarStyle: dark ? ('light' as const) : ('dark' as const),
  };
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
