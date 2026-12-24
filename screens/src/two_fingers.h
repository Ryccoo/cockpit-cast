// Two fingers on a local screen's window (screens.cpp). A tap with two fingers opens the menu, the same
// everywhere. Two fingers that move are a pinch: they zoom the display under them, in steps like a mouse wheel
// (the EFB's maps and charts zoom that way in the sim). Neither presses anything in the cockpit.
// The same rules are in host/public/two-fingers.js and client/lib/two_fingers.dart: change all three.
// Places are in pixels at 96 dpi, times in milliseconds.
#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <map>

class TwoFingers {
public:
    // These fingers are two together (or were, until all are up): they press nothing.
    bool Active() const { return state_ == State::Two || state_ == State::Lifting || state_ == State::Over; }
    bool Has(uint32_t id) const { return fingers_.count(id) != 0; }
    bool Empty() const { return fingers_.empty(); }
    void Clear() { fingers_.clear(); state_ = State::None; }

    double middleX = 0, middleY = 0;  // between the two when the second came down

    // A finger comes down. True: it makes two, so the first one lets go now.
    bool Down(uint32_t id, double x, double y, uint64_t t) {
        fingers_.erase(id);  // its "up" got lost
        if (fingers_.empty()) {
            state_ = State::One;
            firstAt_ = t;
        }
        fingers_[id] = {x, y, x, y};
        if (fingers_.size() == 1) return false;
        if (state_ == State::One && t - firstAt_ < kTogetherMs) {
            state_ = State::Two;
            tap_ = true;
            gap_ = Apart();
            const Finger &a = fingers_.begin()->second, &b = std::next(fingers_.begin())->second;
            middleX = (a.x + b.x) / 2;
            middleY = (a.y + b.y) / 2;
            return true;
        }
        state_ = Active() ? State::Over : State::None;
        return false;
    }

    // Returns the steps to zoom now: more than 0 in, less than 0 out.
    int Move(uint32_t id, double x, double y) {
        auto it = fingers_.find(id);
        if (it == fingers_.end()) return 0;
        Finger& f = it->second;
        f.x = x;
        f.y = y;
        if (state_ != State::Two) return 0;
        if (std::hypot(x - f.x0, y - f.y0) > kSlop) tap_ = false;
        const double now = Apart();
        int n = 0;
        for (; now >= gap_ * kStep; ++n) gap_ *= kStep;
        for (; now <= gap_ / kStep; --n) gap_ /= kStep;
        if (n) tap_ = false;
        return n;
    }

    // True: that was the last finger of a tap with two.
    bool Up(uint32_t id, uint64_t t) {
        if (!fingers_.erase(id)) return false;
        if (state_ == State::Two) state_ = State::Lifting;
        if (!fingers_.empty()) return false;
        const bool menu = state_ == State::Lifting && tap_ && t - firstAt_ < kTapMs;
        state_ = State::None;
        return menu;
    }

    // The system took the finger (a palm, a gesture of its own).
    void Cancel(uint32_t id) {
        if (fingers_.erase(id)) state_ = !fingers_.empty() && Active() ? State::Over : State::None;
    }

private:
    static constexpr uint64_t kTogetherMs = 350;  // the second finger down within this
    static constexpr uint64_t kTapMs = 1000;      // both up again within this
    static constexpr double kSlop = 20;           // moved further: a pinch, not a tap
    static constexpr double kStep = 1.4;          // fingers this much further apart: one step
    static constexpr double kNear = 80;           // closer than this counts as this far apart: a tremble is no zoom

    // None: each finger for itself. One: the first, a second may join. Two: both down. Lifting: one of them is
    // up. Over: no tap and no zoom any more, until all are up.
    enum class State { None, One, Two, Lifting, Over };
    struct Finger { double x, y, x0, y0; };

    double Apart() const {
        const Finger &a = fingers_.begin()->second, &b = std::next(fingers_.begin())->second;
        return std::max(kNear, std::hypot(a.x - b.x, a.y - b.y));
    }

    std::map<uint32_t, Finger> fingers_;
    State state_ = State::None;
    uint64_t firstAt_ = 0;
    bool tap_ = false;
    double gap_ = 0;
};
