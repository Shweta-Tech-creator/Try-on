import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:webview_flutter/webview_flutter.dart';
import '../models/studio_state.dart';
import 'three_stage_webview.dart';

StageBridge createStageBridgeImpl({required String initialUrl}) =>
    WebViewStageBridge(initialUrl: initialUrl);

/// Mobile/Desktop `webview_flutter` implementation connected to `mobile-stage.html`.
class WebViewStageBridge extends BaseStageBridge {
  WebViewStageBridge({required String initialUrl}) {
    _controller = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(const Color(0xFFF6F7FA))
      ..setNavigationDelegate(
        NavigationDelegate(
          onWebResourceError: (error) {
            onBridgeError?.call('3D Stage load error: ${error.description}');
          },
        ),
      )
      ..addJavaScriptChannel(
        'FlutterChannel',
        onMessageReceived: (msg) => handleRawBridgeJson(msg.message),
      )
      ..loadRequest(Uri.parse(initialUrl));
  }

  late final WebViewController _controller;

  @override
  Future<void> loadStageUrl(String url) async {
    await _controller.loadRequest(Uri.parse(url));
  }

  @override
  Future<void> dispatchBridgeCall(String method, [Object? arg]) {
    if (arg == null) {
      return _controller.runJavaScript(
        'window.MobileBridge && window.MobileBridge.$method()',
      );
    }
    if (arg is bool) {
      return _controller.runJavaScript(
        'window.MobileBridge && window.MobileBridge.$method(${arg ? 'true' : 'false'})',
      );
    }
    final literal = jsonEncode(arg is String ? arg : jsonEncode(arg));
    return _controller.runJavaScript(
      'window.MobileBridge && window.MobileBridge.$method($literal)',
    );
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
      innerCanvas: WebViewWidget(controller: _controller),
    );
  }

  @override
  void dispose() {}
}
