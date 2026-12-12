/* ES5 兼容的小工具：为老浏览器补齐 closest / classList.toggle 的第二个参数。
   现代浏览器已经原生支持，这里只在缺失时安装。 */
(function () {
  'use strict';

  if (!Element.prototype.matches) {
    Element.prototype.matches = Element.prototype.msMatchesSelector || Element.prototype.webkitMatchesSelector;
  }
  if (!Element.prototype.closest) {
    Element.prototype.closest = function (selector) {
      var node = this;
      while (node && node.nodeType === 1) {
        if (node.matches(selector)) return node;
        node = node.parentElement;
      }
      return null;
    };
  }

  var proto = typeof DOMTokenList !== 'undefined' ? DOMTokenList.prototype : null;
  if (proto && !/force/.test(String(proto.toggle))) {
    proto.toggle = function (token, force) {
      var has = this.contains(token);
      if (force === undefined) {
        if (has) this.remove(token); else this.add(token);
        return !has;
      }
      if (force && !has) this.add(token);
      if (!force && has) this.remove(token);
      return !!force;
    };
  }
}());
