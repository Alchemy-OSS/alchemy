import { Ionicons } from "@expo/vector-icons";
import {
	Drawer,
	type DrawerContentComponentProps,
	DrawerContentScrollView,
	DrawerItemList,
} from "expo-router/drawer";
import { useThemeColor } from "heroui-native";
import type { ComponentProps } from "react";
import { type ColorValue, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ThemeToggle } from "@/components/theme-toggle";

type IconName = ComponentProps<typeof Ionicons>["name"];

interface DrawerItemProps {
	color: ColorValue;
	focused: boolean;
	size: number;
}

/** Gap between the floating drawer and the screen's edges, as on the web. */
const DRAWER_GAP = 8;
/** The drawer's corner radius: the one React Navigation gives its edge. */
const DRAWER_RADIUS = 16;

function makeLabel(title: string, fallback: string) {
	return ({ color, focused }: Omit<DrawerItemProps, "size">) => (
		<Text style={{ color: focused ? color : fallback }}>{title}</Text>
	);
}

function makeIcon(name: IconName, fallback: string) {
	return ({ color, focused, size }: DrawerItemProps) => (
		<Ionicons color={focused ? color : fallback} name={name} size={size} />
	);
}

const renderThemeToggle = () => <ThemeToggle />;

/**
 * The drawer floats as a card over the dimmed screen: held off the top, the
 * bottom and its own edge by DRAWER_GAP (clear of the notch and the home
 * bar), every corner rounded.
 */
function FloatingDrawerContent(props: DrawerContentComponentProps) {
	const insets = useSafeAreaInsets();
	const background = useThemeColor("background");
	const border = useThemeColor("border");
	return (
		<View
			style={{
				flex: 1,
				paddingBottom: insets.bottom + DRAWER_GAP,
				paddingLeft: insets.left + DRAWER_GAP,
				paddingTop: insets.top + DRAWER_GAP,
			}}
		>
			<View
				style={{
					backgroundColor: background,
					borderColor: border,
					borderCurve: "continuous",
					borderRadius: DRAWER_RADIUS,
					borderWidth: StyleSheet.hairlineWidth,
					flex: 1,
					overflow: "hidden",
				}}
			>
				<DrawerContentScrollView
					{...props}
					contentContainerStyle={{ padding: 12 }}
				>
					<DrawerItemList {...props} />
				</DrawerContentScrollView>
			</View>
		</View>
	);
}

const renderDrawerContent = (props: DrawerContentComponentProps) => (
	<FloatingDrawerContent {...props} />
);

function DrawerLayout() {
	const foreground = useThemeColor("foreground");
	const background = useThemeColor("background");

	return (
		<Drawer
			drawerContent={renderDrawerContent}
			screenOptions={{
				drawerStyle: { backgroundColor: "transparent", borderRadius: 0 },
				drawerType: "front",
				headerRight: renderThemeToggle,
				headerStyle: { backgroundColor: background },
				headerTintColor: foreground,
				headerTitleStyle: { color: foreground, fontWeight: "600" },
			}}
		>
			<Drawer.Screen
				name="index"
				options={{
					drawerIcon: makeIcon("server-outline", foreground),
					drawerLabel: makeLabel("Servers", foreground),
					headerTitle: "Servers",
				}}
			/>
			<Drawer.Screen
				name="account"
				options={{
					drawerIcon: makeIcon("person-circle-outline", foreground),
					drawerLabel: makeLabel("Account", foreground),
					headerTitle: "Account",
				}}
			/>
			<Drawer.Screen
				name="ai"
				options={{
					drawerIcon: makeIcon("chatbubble-ellipses-outline", foreground),
					drawerLabel: makeLabel("AI", foreground),
					headerTitle: "AI",
				}}
			/>
		</Drawer>
	);
}

export default DrawerLayout;
