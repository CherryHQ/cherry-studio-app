import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import React from 'react';
import { Platform } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

describe('@cherrystudio/liquid-material', () => {
  const originalOS = Platform.OS;

  afterEach(() => {
    Platform.OS = originalOS;
    jest.resetModules();
    jest.clearAllMocks();
  });

  test('degrades cleanly to null views and false capabilities when native module is absent', () => {
    Platform.OS = 'android';
    jest.doMock('expo', () => ({
      requireNativeView: jest.fn(),
      requireOptionalNativeModule: jest.fn(() => null),
    }));

    const mod = require('../index') as typeof import('../index');
    expect(mod.liquidMaterialCapabilities).toEqual({
      supportsNativeScrollEdgeEffects: false,
      supportsAndroidGpuMaterial: false,
      supportsAndroidAgsl: false,
    });
    expect(mod.LiquidBackdropHostView).toBeNull();
    expect(mod.LiquidScrollEdgeEffectView).toBeNull();
    expect(mod.LiquidEdgeBlurView).toBeNull();
    expect(mod.LiquidGlassSurfaceView).toBeNull();
    expect(() => mod.requestLiquidBackdropRescan('chat')).not.toThrow();
  });

  test('resolves iOS native views and forwards requestLiquidBackdropRescan when available', () => {
    Platform.OS = 'ios';
    const requestBackdropRescan = jest.fn();
    const requireNativeView = jest.fn(
      (_moduleName: string, viewName: string) => (props: Record<string, unknown>) =>
        React.createElement(viewName, props),
    );
    jest.doMock('expo', () => ({
      requireNativeView,
      requireOptionalNativeModule: jest.fn(() => ({
        supportsNativeScrollEdgeEffects: true,
        supportsAndroidGpuMaterial: false,
        supportsAndroidAgsl: false,
        requestBackdropRescan,
      })),
    }));

    const mod = require('../index') as typeof import('../index');
    expect(mod.liquidMaterialCapabilities).toEqual({
      supportsNativeScrollEdgeEffects: true,
      supportsAndroidGpuMaterial: false,
      supportsAndroidAgsl: false,
    });
    expect(mod.LiquidBackdropHostView).not.toBeNull();
    expect(mod.LiquidScrollEdgeEffectView).not.toBeNull();
    expect(mod.LiquidEdgeBlurView).toBeNull();
    expect(mod.LiquidGlassSurfaceView).toBeNull();

    mod.requestLiquidBackdropRescan('chat-scope');
    expect(requestBackdropRescan).toHaveBeenCalledWith('chat-scope');
  });

  test('resolves Android GPU views and converts semantic color values via processColor', () => {
    Platform.OS = 'android';
    const requireNativeView = jest.fn(
      (_moduleName: string, viewName: string) => (props: Record<string, unknown>) =>
        React.createElement(viewName, props),
    );
    jest.doMock('expo', () => ({
      requireNativeView,
      requireOptionalNativeModule: jest.fn(() => ({
        supportsNativeScrollEdgeEffects: false,
        supportsAndroidGpuMaterial: true,
        supportsAndroidAgsl: true,
      })),
    }));

    const mod = require('../index') as typeof import('../index');
    expect(mod.liquidMaterialCapabilities).toEqual({
      supportsNativeScrollEdgeEffects: false,
      supportsAndroidGpuMaterial: true,
      supportsAndroidAgsl: true,
    });
    expect(mod.LiquidBackdropHostView).not.toBeNull();
    expect(mod.LiquidScrollEdgeEffectView).toBeNull();
    expect(mod.LiquidEdgeBlurView).not.toBeNull();
    expect(mod.LiquidGlassSurfaceView).not.toBeNull();

    const EdgeBlur = mod.LiquidEdgeBlurView!;
    const GlassSurface = mod.LiquidGlassSurfaceView!;
    let renderer: ReactTestRenderer;
    act(() => {
      renderer = create(
        <>
          <EdgeBlur
            backdropId="chat"
            blurRadius={24}
            edge="top"
            solidFraction={0.48}
            tintColor="#ffffff"
            tintOpacity={0.32}
          />
          <GlassSurface
            backdropId="chat"
            cornerRadius={20}
            specularColor="#ffffff"
            tintColor="#121212"
          />
        </>,
      );
    });

    const edgeNode = renderer!.root.findByType('LiquidEdgeBlurView' as never);
    expect(edgeNode.props.tintColor).toBe(0xffffffff | 0);
    expect(edgeNode.props.backdropId).toBe('chat');

    const glassNode = renderer!.root.findByType('LiquidGlassSurfaceView' as never);
    expect(glassNode.props.tintColor).toBe(0xff121212 | 0);
    expect(glassNode.props.specularColor).toBe(0xffffffff | 0);
  });

  test('iOS LiquidBackdropHostView skips scroll-view scanning when no edge or consumer needs binding', () => {
    const swiftSource = readFileSync(
      resolve(__dirname, '../ios/LiquidBackdropHostView.swift'),
      'utf8',
    );
    expect(swiftSource).toContain('func hasConsumers(for id: String) -> Bool');
    expect(swiftSource).toContain('private var needsScrollViewBinding: Bool');
    expect(swiftSource).toContain('host.scheduleScrollViewScan()');
    expect(swiftSource).toContain(
      'if isHostEnabled && window != nil && needsScrollViewBinding && (resolvedScrollView == nil || resolvedScrollView?.window == nil)',
    );
    expect(swiftSource).toContain(
      'guard window != nil, isHostEnabled, needsScrollViewBinding else',
    );
  });
});
