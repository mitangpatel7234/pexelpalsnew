!function ($) {
  "use strict";

  const restArguments = function (fn, startIndex) {
    return startIndex = startIndex == null ? fn.length - 1 : +startIndex,
      function () {
        const length = Math.max(arguments.length - startIndex, 0);
        const rest = Array(length);
        let index = 0;

        while (index < length) {
          rest[index] = arguments[index + startIndex];
          index += 1;
        }

        switch (startIndex) {
          case 0:
            return fn.call(this, rest);
          case 1:
            return fn.call(this, arguments[0], rest);
          case 2:
            return fn.call(this, arguments[0], arguments[1], rest);
          default: {
            const args = Array(startIndex + 1);
            for (index = 0; index < startIndex; index += 1) {
              args[index] = arguments[index];
            }
            args[startIndex] = rest;
            return fn.apply(this, args);
          }
        }
      };
  };

  const tpDelay = restArguments(function (fn, wait, args) {
    return setTimeout(function () {
      return fn.apply(null, args);
    }, wait);
  });

  window.tpDebounce = function (fn, wait, immediate) {
    let timeout;
    let result;

    const later = function (context, args) {
      timeout = null;
      if (args) {
        result = fn.apply(context, args);
      }
    };

    const debounced = restArguments(function (args) {
      if (timeout) {
        clearTimeout(timeout);
      }

      if (immediate) {
        const callNow = !timeout;
        timeout = setTimeout(later, wait);
        if (callNow) {
          result = fn.apply(this, args);
        }
      } else {
        timeout = tpDelay(later, wait, this, args);
      }

      return result;
    });

    debounced.cancel = function () {
      clearTimeout(timeout);
      timeout = null;
    };

    return debounced;
  };

  const pluginName = "tpThrowable";
  const defaults = {
    roundness: "sharp",
    scrollGravity: false
  };

  class ThrowableScene {
    constructor(element, options) {
      this._defaults = defaults;
      this._name = pluginName;
      this.options = { ...defaults, ...options };
      this.DOM = {
        element,
        $element: $(element),
        throwables: Array.from(element.querySelectorAll("[data-px-throwable-el]"))
      };
      this.reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
      this.onWindowResize = tpDebounce(this.onWindowResize.bind(this), 150);
      this.onVisibilityChange = this.onVisibilityChange.bind(this);
      this.handleTick = this.handleTick.bind(this);
      this.forwardMouseUp = this.forwardMouseUp.bind(this);
      this.forwardMouseMove = this.forwardMouseMove.bind(this);
      this.initialized = false;
      this.destroyed = false;
      this.runnerEnabled = false;
      this.rainStarted = false;
      this.topBoundaryReady = false;
      this.scrollGravityEnabled = false;
      this.isDraggingBody = false;
      this.bodies = [];
      this.bodyViews = [];
      this.timeouts = [];
      this.init();
    }

    init() {
      if (!this.DOM.throwables.length) {
        return;
      }

      this.bindResize();
      this.bindVisibility();
      this.createObservers();
    }

    createObservers() {
      this.initObserver = new IntersectionObserver((entries) => {
        const entry = entries[0];
        if (!entry) {
          return;
        }

        if (entry.isIntersecting) {
          this.ensureInitialized();
        }
      }, {
        rootMargin: "250px 0px"
      });

      this.viewportObserver = new IntersectionObserver((entries) => {
        const entry = entries[0];
        if (!entry) {
          return;
        }

        if (entry.isIntersecting) {
          this.ensureInitialized();
          this.setRunnerEnabled(true);
          if (!this.rainStarted) {
            this.revealBodies();
            this.startRain();
          }
        } else {
          this.setRunnerEnabled(false);
        }
      }, {
        threshold: 0.01
      });

      this.initObserver.observe(this.DOM.element);
      this.viewportObserver.observe(this.DOM.element);
    }

    bindResize() {
      window.addEventListener("resize", this.onWindowResize, { passive: true });
    }

    bindVisibility() {
      document.addEventListener("visibilitychange", this.onVisibilityChange);
    }

    onVisibilityChange() {
      if (document.hidden) {
        this.setRunnerEnabled(false);
      } else if (this.isElementVisible()) {
        this.setRunnerEnabled(true);
      }
    }

    ensureInitialized() {
      if (this.initialized || this.destroyed) {
        return;
      }

      this.initialized = true;
      this.measureScene();
      this.createWorld();
      this.createBoundaries();
      this.createBodies();
      Matter.Events.on(this.runner, "tick", this.handleTick);
    }

    measureScene() {
      this.height = this.DOM.element.offsetHeight;
      this.width = this.DOM.element.offsetWidth;
      this.halfHeight = this.height / 2;
    }

    createWorld() {
      this.engine = Matter.Engine.create({
        enableSleeping: false,
        positionIterations: 8,
        velocityIterations: 6,
        constraintIterations: 2
      });
      this.runner = Matter.Runner.create();
      this.engine.gravity.y = this.reduceMotion.matches ? 0.5 : 0.8;

      this.mouse = Matter.Mouse.create(this.DOM.element);
      this.mouseElement = this.mouse.element || this.DOM.element;
      this.mouseDownOrigin = this.mouse.mousedown;
      this.mouseMoveOrigin = this.mouse.mousemove;
      this.mouseUpOrigin = this.mouse.mouseup;

      ["wheel", "mousewheel", "DOMMouseScroll"].forEach((type) => {
        try {
          this.mouseElement.removeEventListener(type, this.mouse.mousewheel);
        } catch (error) {
        }
      });

      this.mouse.mousewheel = function () {
      };

      this.mouseElement.removeEventListener("touchstart", this.mouseDownOrigin);
      this.mouseElement.removeEventListener("touchmove", this.mouseMoveOrigin);
      this.mouseElement.removeEventListener("touchend", this.mouseUpOrigin);

      this.touchStartHandler = (event) => {
        if (event.target.closest("[data-px-throwable-el]")) {
          this.isDraggingBody = true;
          this.mouseDownOrigin(event);
        } else {
          this.isDraggingBody = false;
          this.mouseDownOrigin(this.createMockTouchEvent(event));
        }
      };

      this.touchMoveHandler = (event) => {
        if (this.isDraggingBody) {
          this.mouseMoveOrigin(event);
        } else {
          this.mouseMoveOrigin(this.createMockTouchEvent(event));
        }
      };

      this.touchEndHandler = (event) => {
        this.isDraggingBody = false;
        this.mouseUpOrigin(this.createMockTouchEvent(event));
      };

      this.mouseElement.addEventListener("touchstart", this.touchStartHandler, { passive: false });
      this.mouseElement.addEventListener("touchmove", this.touchMoveHandler, { passive: false });
      this.mouseElement.addEventListener("touchend", this.touchEndHandler, { passive: true });
      document.addEventListener("mouseup", this.forwardMouseUp, { passive: true });
      document.addEventListener("mousemove", this.forwardMouseMove, { passive: true });

      this.mouseConstraint = Matter.MouseConstraint.create(this.engine, {
        mouse: this.mouse,
        constraint: {
          render: { visible: false }
        }
      });

      Matter.Composite.add(this.engine.world, [this.mouseConstraint]);
      Matter.Runner.start(this.runner, this.engine);

      Matter.Events.on(this.mouseConstraint, "mousedown", () => {
        this.DOM.element.style.pointerEvents = "auto";
      });

      Matter.Events.on(this.mouseConstraint, "mouseup", () => {
        this.DOM.element.style.pointerEvents = "";
      });

      this.setRunnerEnabled(false);
    }

    createMockTouchEvent(event) {
      return {
        preventDefault: function () {
        },
        changedTouches: event.changedTouches,
        pageX: event.pageX,
        pageY: event.pageY,
        button: event.button,
        type: event.type
      };
    }

    forwardMouseUp(event) {
      if (this.mouse && this.mouse.button !== -1) {
        this.mouse.mouseup(event);
      }
    }

    forwardMouseMove(event) {
      if (this.mouseConstraint && this.mouseConstraint.body) {
        this.mouse.mousemove(event);
      }
    }

    createBoundaries() {
      const sectionElement = this.DOM.element.closest(".px-capsule-area") || this.DOM.element;
      const sectionHeight = sectionElement.offsetHeight || 1200;
      const wallHeight = Math.max(sectionHeight * 4, this.height * 4);

      this.boundStart = Matter.Bodies.rectangle(-250, this.halfHeight, 500, wallHeight, { isStatic: true });
      this.boundEnd = Matter.Bodies.rectangle(this.width + 250, this.halfHeight, 500, wallHeight, { isStatic: true });
      this.boundBottom = Matter.Bodies.rectangle(this.width / 2, this.height + 250, 2 * this.width, 500, { isStatic: true });

      Matter.Composite.add(this.engine.world, [this.boundBottom, this.boundStart, this.boundEnd]);
    }

    createBodies() {
      const count = this.DOM.throwables.length;
      this.bodyViews = this.DOM.throwables.map((throwable, index) => {
        const capsule = throwable.querySelector("span") || throwable;
        const rect = throwable.getBoundingClientRect();
        const width = Math.max(rect.width, 40);
        const height = Math.max(rect.height, 40);
        const brRaw = window.getComputedStyle(capsule).borderTopLeftRadius || window.getComputedStyle(capsule).borderRadius || "";
        const isCircle = Math.abs(width - height) <= 4 && (brRaw.includes("%") ? parseFloat(brRaw) >= 50 : parseFloat(brRaw) >= Math.min(width, height) / 2 || this.options.roundness === "circle");
        const radius = isCircle ? Math.min(width, height) / 2 : (this.options.roundness === "sharp" ? 0 : height / 2);
        const angle = gsap.utils.random(-0.15 * Math.PI, 0.15 * Math.PI);
        const minX = width / 2 + 12;
        const maxX = Math.max(minX + 1, this.width - width / 2 - 12);
        const laneStep = count > 1 ? (maxX - minX) / count : 0;
        const laneBase = minX + laneStep * ((index * 3) % count);
        const x = gsap.utils.clamp(minX, maxX, laneBase + gsap.utils.random(0, Math.max(10, laneStep)));
        const y = -(height / 2 + 20) - index * (height * 0.65);
        const bodyOptions = {
          angle,
          isStatic: true,
          restitution: 0.35,
          friction: 0.1,
          frictionAir: 0.015
        };
        const body = isCircle
          ? Matter.Bodies.circle(x, y, radius, bodyOptions)
          : Matter.Bodies.rectangle(x, y, width, height, {
              ...bodyOptions,
              chamfer: { radius }
            });

        gsap.set(capsule, { transformOrigin: "50% 50%" });

        const view = {
          wrapperX: gsap.quickSetter(throwable, "x", "px"),
          wrapperY: gsap.quickSetter(throwable, "y", "px"),
          rotate: gsap.quickSetter(capsule, "rotation", "rad"),
          width,
          height,
          radius,
          isCircle
        };

        view.rotate(body.angle);
        view.wrapperX(body.position.x - width / 2);
        view.wrapperY(body.position.y - height / 2);

        this.bodies.push(body);
        Matter.Composite.add(this.engine.world, [body]);

        return view;
      });
    }

    handleTick() {
      if (!this.runnerEnabled) {
        return;
      }

      const bodyCount = this.bodies.length;
      for (let index = 0; index < bodyCount; index += 1) {
        const body = this.bodies[index];
        const view = this.bodyViews[index];

        view.rotate(body.angle);
        view.wrapperX(body.position.x - view.width / 2);
        view.wrapperY(body.position.y - view.height / 2);
      }

      if (!this.topBoundaryReady) {
        const allEntered = this.bodies.every((body, index) => {
          const view = this.bodyViews[index];
          return body.position.y > view.height / 2 + 20;
        });
        if (allEntered) {
          this.createTopBoundary();
          if (this.options.scrollGravity) {
            this.enableScrollGravity();
          }
          this.topBoundaryReady = true;
        }
      }
    }

    createTopBoundary() {
      this.boundTop = Matter.Bodies.rectangle(this.width / 2, -250, 2 * this.width, 500, { isStatic: true });
      Matter.Composite.add(this.engine.world, [this.boundTop]);
    }

    enableScrollGravity() {
      if (this.scrollGravityEnabled) {
        return;
      }

      this.scrollGravityEnabled = true;
      this.lastScrollTop = document.documentElement.scrollTop - document.documentElement.clientTop;
      this.scrollGravityTick = () => {
        const scrollTop = document.documentElement.scrollTop - document.documentElement.clientTop;
        const delta = scrollTop - this.lastScrollTop;
        this.engine.gravity.y = 0.7 - gsap.utils.clamp(-2, 4, 0.1 * delta);
        this.lastScrollTop = scrollTop;
      };

      Matter.Events.on(this.runner, "tick", this.scrollGravityTick);
    }

    revealBodies() {
      this.DOM.throwables.forEach((throwable) => {
        gsap.to(throwable, {
          opacity: 1,
          duration: 0.35,
          overwrite: true
        });
      });
    }

    startRain() {
      if (this.rainStarted) {
        return;
      }

      this.rainStarted = true;

      this.bodies.forEach((body, index) => {
        const timeoutId = window.setTimeout(() => {
          Matter.Body.setStatic(body, false);
        }, 80 * index);

        this.timeouts.push(timeoutId);
      });
    }

    setRunnerEnabled(enabled) {
      const nextValue = !!enabled && !document.hidden;
      this.runnerEnabled = nextValue;
      if (this.runner) {
        this.runner.enabled = nextValue;
      }
    }

    isElementVisible() {
      const rect = this.DOM.element.getBoundingClientRect();
      return rect.bottom > 0 && rect.top < window.innerHeight;
    }

    updateBoundaries() {
      if (this.boundTop) {
        Matter.Body.setPosition(this.boundTop, { x: this.width / 2, y: -250 });
        Matter.Body.setVertices(
          this.boundTop,
          Matter.Bodies.rectangle(this.width / 2, -250, 2 * this.width, 500, { isStatic: true }).vertices
        );
      }

      if (this.boundStart) {
        Matter.Body.setPosition(this.boundStart, { x: -250, y: this.halfHeight });
        Matter.Body.setVertices(
          this.boundStart,
          Matter.Bodies.rectangle(-250, this.halfHeight, 500, 4 * this.height, { isStatic: true }).vertices
        );
      }

      if (this.boundEnd) {
        Matter.Body.setPosition(this.boundEnd, { x: this.width + 250, y: this.halfHeight });
        Matter.Body.setVertices(
          this.boundEnd,
          Matter.Bodies.rectangle(this.width + 250, this.halfHeight, 500, 4 * this.height, { isStatic: true }).vertices
        );
      }

      if (this.boundBottom) {
        Matter.Body.setPosition(this.boundBottom, { x: this.width / 2, y: this.height + 250 });
        Matter.Body.setVertices(
          this.boundBottom,
          Matter.Bodies.rectangle(this.width / 2, this.height + 250, 2 * this.width, 500, { isStatic: true }).vertices
        );
      }
    }

    updateBodies() {
      this.DOM.throwables.forEach((throwable, index) => {
        const body = this.bodies[index];
        const view = this.bodyViews[index];
        const rect = throwable.getBoundingClientRect();
        const width = Math.max(rect.width, 40);
        const height = Math.max(rect.height, 40);
        const radius = view.isCircle ? Math.min(width, height) / 2 : (this.options.roundness === "sharp" ? 0 : height / 2);
        const nextBody = view.isCircle
          ? Matter.Bodies.circle(body.position.x, body.position.y, radius, { angle: body.angle })
          : Matter.Bodies.rectangle(body.position.x, body.position.y, width, height, {
              chamfer: { radius },
              angle: body.angle
            });

        view.width = width;
        view.height = height;
        view.radius = radius;

        Matter.Body.setVertices(body, nextBody.vertices);

        const clampedX = gsap.utils.clamp(width / 2, Math.max(width / 2, this.width - width / 2), body.position.x);
        const clampedY = Math.min(this.height - height / 2, body.position.y);
        if (clampedX !== body.position.x || clampedY !== body.position.y) {
          Matter.Body.setPosition(body, { x: clampedX, y: clampedY });
        }

        view.wrapperX(body.position.x - width / 2);
        view.wrapperY(body.position.y - height / 2);
      });
    }

    refresh() {
      if (!this.initialized) {
        return;
      }

      const nextHeight = this.DOM.element.offsetHeight;
      const nextWidth = this.DOM.element.offsetWidth;

      if (nextHeight === this.height && nextWidth === this.width) {
        return;
      }

      this.height = nextHeight;
      this.width = nextWidth;
      this.halfHeight = this.height / 2;

      window.requestAnimationFrame(() => {
        this.updateBoundaries();
        this.updateBodies();
      });
    }

    onWindowResize() {
      this.refresh();
    }

    destroy() {
      this.destroyed = true;
      this.setRunnerEnabled(false);

      if (this.initObserver) {
        this.initObserver.disconnect();
      }

      if (this.viewportObserver) {
        this.viewportObserver.disconnect();
      }

      this.timeouts.forEach((timeoutId) => {
        clearTimeout(timeoutId);
      });

      if (this.scrollGravityTick && this.runner) {
        Matter.Events.off(this.runner, "tick", this.scrollGravityTick);
      }

      if (this.runner) {
        Matter.Events.off(this.runner, "tick", this.handleTick);
        Matter.Runner.stop(this.runner);
      }

      if (this.engine) {
        Matter.World.clear(this.engine.world, false);
        Matter.Engine.clear(this.engine);
      }

      if (this.mouseElement) {
        this.mouseElement.removeEventListener("touchstart", this.touchStartHandler);
        this.mouseElement.removeEventListener("touchmove", this.touchMoveHandler);
        this.mouseElement.removeEventListener("touchend", this.touchEndHandler);
      }

      document.removeEventListener("mouseup", this.forwardMouseUp);
      document.removeEventListener("mousemove", this.forwardMouseMove);
      document.removeEventListener("visibilitychange", this.onVisibilityChange);
      window.removeEventListener("resize", this.onWindowResize);
    }
  }

  $.fn[pluginName] = function (options) {
    return this.each(function () {
      const pluginOptions = { ...$(this).data("throwable-options"), ...options };
      if (!$.data(this, "plugin_" + pluginName)) {
        $.data(this, "plugin_" + pluginName, new ThrowableScene(this, pluginOptions));
      }
    });
  };
}(jQuery);

jQuery(function ($) {
  $("[data-px-throwable-scene]").tpThrowable({
    scrollGravity: false
  });
});
