// Expo generates expo-env.d.ts locally and it is git-ignored, so CI never has it.
// This committed copy of its reference gives tsc the Expo types (CSS and asset imports) everywhere.
/// <reference types="expo/types" />
