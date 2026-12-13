// window.fishpocket 的独立 iOS 实现。
// Mini App（App.jsx / saved.js）只认 window.fishpocket 这几个方法；Fish Pocket 宿主提供它们，
// 这里改成经 WKScriptMessageHandler "fishpocket" 交给 Swift（Bridge.swift）处理：
//   storage.get / storage.set / storage.onChange   → UserDefaults
//   calendar.getEvents / calendar.addEvent         → EventKit
// 页面侧只负责：编号、把 Date 变成时间戳（postMessage 不收 Date）、等回执。
(function () {
  'use strict';

  var port = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.fishpocket;
  var seq = 0;
  var pending = {};
  var listeners = [];

  function call(method, args) {
    return new Promise(function (resolve, reject) {
      if (!port) {
        reject({ code: 'unavailable', message: 'native bridge missing' });
        return;
      }
      var id = ++seq;
      pending[id] = { resolve: resolve, reject: reject };
      port.postMessage({ id: id, method: method, args: args });
    });
  }

  // Date → {__date: 毫秒}，其余原样；原生侧按 __date 还原。
  // 用 toString 判断而不是 instanceof：跨 realm（比如 iframe）的 Date 也能认出来。
  function isDate(value) {
    return Object.prototype.toString.call(value) === '[object Date]';
  }
  function plain(value) {
    if (isDate(value)) return { __date: value.getTime() };
    if (Array.isArray(value)) return value.map(plain);
    if (value && typeof value === 'object') {
      var out = {};
      for (var key in value) out[key] = plain(value[key]);
      return out;
    }
    return value;
  }

  // 原生回调用这两个把 Promise 结掉。
  window.__fp = {
    resolve: function (id, value) {
      var p = pending[id];
      delete pending[id];
      if (p) p.resolve(value);
    },
    reject: function (id, error) {
      var p = pending[id];
      delete pending[id];
      if (p) p.reject(error);
    },
    // storage 的值被别处改了（目前只有本 app 自己，留作 Widget/扩展等以后用）。
    change: function (key, value) {
      listeners.slice().forEach(function (fn) {
        try { fn({ key: key, value: value }); } catch (error) { console.error(error); }
      });
    },
  };

  var METHODS = ['storage.get', 'storage.set', 'calendar.getEvents', 'calendar.addEvent'];

  window.fishpocket = {
    canUse: function (method) {
      return METHODS.indexOf(method) !== -1;
    },
    storage: {
      get: function (key) {
        return call('storage.get', [key]);
      },
      set: function (key, value) {
        return call('storage.set', [key, plain(value)]);
      },
      onChange: function (fn) {
        listeners.push(fn);
        return function () {
          var index = listeners.indexOf(fn);
          if (index >= 0) listeners.splice(index, 1);
        };
      },
    },
    calendar: {
      getEvents: function (options) {
        return call('calendar.getEvents', [plain(options || {})]);
      },
      addEvent: function (options) {
        return call('calendar.addEvent', [plain(options || {})]);
      },
    },
  };
})();
