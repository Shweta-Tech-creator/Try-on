import 'dart:convert';
import 'dart:js_interop';
import 'dart:ui_web' as ui_web;
import 'package:flutter/material.dart';
import 'package:web/web.dart' as web;
import '../models/studio_state.dart';
import 'three_stage_webview.dart';

StageBridge createStageBridgeImpl({required String initialUrl}) =>
    WebIframeStageBridge(initialUrl: initialUrl);

int _viewSeq = 0;

/// Flutter Web / Chrome `HTMLIFrameElement` bridge communicating with `mobile-stage.html`
/// over cross-frame `window.postMessage`.
class WebIframeStageBridge extends BaseStageBridge {
  WebIframeStageBridge({required String initialUrl})
      : _viewType = 'vto-three-stage-${++_viewSeq}' {
    _listener = ((web.Event event) {
      final msg = event as web.MessageEvent;
      final raw = msg.data?.dartify();
      if (raw is String) {
        handleRawBridgeJson(raw);
      }
    }).toJS;
    web.window.addEventListener('message', _listener);

    _iframe = web.HTMLIFrameElement()
      ..src = initialUrl
      ..style.border = 'none'
      ..style.width = '100%'
      ..style.height = '100%'
      ..style.backgroundColor = '#F6F7FA'
      ..setAttribute('allow', 'webgl; accelerometer; gyroscope');

    ui_web.platformViewRegistry.registerViewFactory(
      _viewType,
      (int viewId) => _iframe,
    );
  }

  final String _viewType;
  late final web.HTMLIFrameElement _iframe;
  late final web.EventListener _listener;

  @override
  Future<void> loadStageUrl(String url) async {
    _iframe.src = url;
  }

  @override
  Future<void> dispatchBridgeCall(String method, [Object? arg]) async {
    final Object? wireArg =
        arg == null ? null : (arg is Map ? jsonEncode(arg) : arg);
    final payload = <String, dynamic>{
      'vtoBridgeCall': method,
      'arg': ?wireArg,
    }.jsify();
    _iframe.contentWindow?.postMessage(payload, '*'.toJS);
  }

  @override
  Widget buildStageWidget({
    required StudioState state,
    required VoidCallback onOpenServerConfig,
  }) {
    return buildSharedStageShell(
      state: state,
      bridge: this,
      onOpenServerConfig: onOpenServerConfig,
      innerCanvas: HtmlElementView(viewType: _viewType),
    );
  }

  @override
  void dispose() {
    web.window.removeEventListener('message', _listener);
  }
}
