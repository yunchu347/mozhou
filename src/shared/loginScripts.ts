/**
 * Small, dependency-free scripts shared by the visible login screen and the
 * hidden form transport. They only touch the page in the caller's own
 * persistent session; no credentials are written to logs or storage here.
 */
export function hasLoginFormScript(): string {
  return `(function () {
    return Boolean(document.querySelector('input[type="password"]'));
  })()`
}

export function fillLoginScript(username: string, password: string): string {
  return `(function (username, password) {
    const inputs = Array.from(document.querySelectorAll('input'));
    const visible = function (input) {
      const rect = input.getBoundingClientRect();
      const style = window.getComputedStyle(input);
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    };
    const user = inputs.find(function (input) {
      if (!visible(input) || input.type === 'password') return false;
      const hint = ((input.name || '') + ' ' + (input.id || '') + ' ' + (input.placeholder || '') + ' ' + (input.autocomplete || '')).toLowerCase();
      return /user|account|login|工号|学号|账号|用户名/.test(hint);
    });
    const pass = inputs.find(function (input) { return visible(input) && input.type === 'password'; });
    if (!user || !pass) return false;
    const setValue = function (input, value) {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    setValue(user, username);
    setValue(pass, password);
    return true;
  })(${JSON.stringify(username)}, ${JSON.stringify(password)})`
}

export function clickLoginButtonScript(): string {
  return `(function () {
    const nodes = Array.from(document.querySelectorAll('button, input[type="button"], input[type="submit"], a'));
    const visible = function (node) {
      const rect = node.getBoundingClientRect();
      const style = window.getComputedStyle(node);
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    };
    const hit = nodes.find(function (node) {
      if (!visible(node)) return false;
      const text = ((node.textContent || '') + ' ' + (node.value || '')).replace(/\\s+/g, '');
      return text === '登录' || text === '立即登录' || text.indexOf('登录') === 0;
    });
    if (!hit) return false;
    hit.click();
    return true;
  })()`
}

export function captchaImageScript(): string {
  return `(function () {
    const hintOf = function (el) {
      return ((el.id || '') + ' ' + (el.className || '') + ' ' + (el.getAttribute('alt') || '') + ' ' + (el.getAttribute('src') || '')).toLowerCase();
    };
    const images = Array.from(document.images || []);
    const image = images.find(function (img) {
      const rect = img.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && /captcha|verify|验证码|checkcode|code/.test(hintOf(img));
    });
    if (image) {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth || image.width;
        canvas.height = image.naturalHeight || image.height;
        canvas.getContext('2d').drawImage(image, 0, 0);
        return canvas.toDataURL('image/png').split(',')[1];
      } catch (error) { return null; }
    }
    const canvases = Array.from(document.querySelectorAll('canvas'));
    const canvas = canvases.find(function (item) {
      const rect = item.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && /captcha|verify|验证码|checkcode|code/.test(hintOf(item));
    });
    if (canvas) return canvas.toDataURL('image/png').split(',')[1];
    return null;
  })()`
}

export function fillCaptchaScript(text: string): string {
  return `(function (text) {
    const inputs = Array.from(document.querySelectorAll('input'));
    const input = inputs.find(function (item) {
      const hint = ((item.name || '') + ' ' + (item.id || '') + ' ' + (item.placeholder || '')).toLowerCase();
      return item.type !== 'hidden' && /captcha|verify|验证码|checkcode|code/.test(hint);
    });
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })(${JSON.stringify(text)})`
}
