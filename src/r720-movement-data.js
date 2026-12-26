// AI-painted sprite data. Bonzi: tools/prepare-r720-movement-art.mjs. Clippy's lines are written
// by tools/process-r729-hero.py; see r720-locomotion-data.js for the fields.
export const R720_MOVEMENT_MANIFEST = {
  "r720_clippy_jump_rise": "r729/player/clippy_jump_rise.png",
  "r720_clippy_legs_rise": "r729/player/clippy_legs_rise.png",
  "r720_clippy_jump_apex": "r729/player/clippy_jump_apex.png",
  "r720_clippy_legs_apex": "r729/player/clippy_legs_apex.png",
  "r720_clippy_jump_fall": "r729/player/clippy_jump_fall.png",
  "r720_clippy_legs_fall": "r729/player/clippy_legs_fall.png",
  "r720_clippy_legs_climb": "r729/player/clippy_legs_climb.png",
  "r720_clippy_climb_1": "r729/player/clippy_climb_1.png",
  "r720_clippy_climb_2": "r729/player/clippy_climb_2.png",
  "r720_clippy_climb_3": "r729/player/clippy_climb_3.png",
  "r720_clippy_climb_4": "r729/player/clippy_climb_4.png",
  "r720_clippy_ledge_hang": "r729/player/clippy_ledge_hang.png",
  "r720_clippy_ledge_pullup": "r729/player/clippy_crouch_brace.png",
  "r720_clippy_landing": "r729/player/clippy_crouch.png",
  "r720_bonzi_jump_rise": "r720/movement/bonzi_jump_rise.png",
  "r720_bonzi_jump_apex": "r720/movement/bonzi_jump_apex.png",
  "r720_bonzi_jump_fall": "r720/movement/bonzi_jump_fall.png",
  "r720_bonzi_air_neutral": "r720/movement/bonzi_air_neutral.png",
  "r720_bonzi_air_fire": "r720/movement/bonzi_air_fire.png",
  "r720_bonzi_air_fire_up": "r720/movement/bonzi_air_fire_up.png",
  "r720_bonzi_air_fire_down": "r720/movement/bonzi_air_fire_down.png",
  "r720_bonzi_air_fire_recoil": "r720/movement/bonzi_air_fire_recoil.png",
  "r720_bonzi_climb_1": "r720/movement/bonzi_climb_1.png",
  "r720_bonzi_climb_2": "r720/movement/bonzi_climb_2.png",
  "r720_bonzi_climb_3": "r720/movement/bonzi_climb_3.png",
  "r720_bonzi_climb_4": "r720/movement/bonzi_climb_4.png",
  "r720_bonzi_climb_fire": "r720/movement/bonzi_climb_fire.png",
  "r720_bonzi_ledge_hang": "r720/movement/bonzi_ledge_hang.png",
  "r720_bonzi_ledge_pullup": "r720/movement/bonzi_ledge_pullup.png",
  "r720_bonzi_landing": "r720/movement/bonzi_landing.png"
};

export const R720_MOVEMENT_DATA = {
  "r720_clippy_jump_rise": {"character": "clippy", "pose": "jump_rise", "anchorX": 24, "grip": [36, 27], "front": [[34, 24, 4], [33, 25, 6], [24, 26, 8], [33, 26, 6], [23, 27, 16], [23, 28, 15], [24, 29, 13]]},
  "r720_clippy_legs_rise": {"character": "clippy", "pose": "legs_rise", "anchorX": 24, "drop": 2},
  "r720_clippy_jump_apex": {"character": "clippy", "pose": "jump_apex", "anchorX": 24, "grip": [36, 27], "front": [[34, 24, 4], [33, 25, 6], [24, 26, 8], [33, 26, 6], [23, 27, 16], [23, 28, 15], [24, 29, 13]]},
  "r720_clippy_legs_apex": {"character": "clippy", "pose": "legs_apex", "anchorX": 24, "drop": 2},
  "r720_clippy_jump_fall": {"character": "clippy", "pose": "jump_fall", "anchorX": 24, "grip": [36, 27], "front": [[34, 24, 4], [33, 25, 6], [24, 26, 8], [33, 26, 6], [23, 27, 16], [23, 28, 15], [24, 29, 13]]},
  "r720_clippy_legs_fall": {"character": "clippy", "pose": "legs_fall", "anchorX": 24, "drop": 2},
  "r720_clippy_legs_climb": {"character": "clippy", "pose": "legs_climb", "anchorX": 24},
  "r720_clippy_climb_1": {"character": "clippy", "pose": "climb_1", "anchorX": 24, "grip": null},
  "r720_clippy_climb_2": {"character": "clippy", "pose": "climb_2", "anchorX": 24, "grip": null},
  "r720_clippy_climb_3": {"character": "clippy", "pose": "climb_3", "anchorX": 24, "grip": null},
  "r720_clippy_climb_4": {"character": "clippy", "pose": "climb_4", "anchorX": 24, "grip": null},
  "r720_clippy_ledge_hang": {"character": "clippy", "pose": "ledge_hang", "anchorX": 24, "grip": null, "sink": 21},
  "r720_clippy_ledge_pullup": {"character": "clippy", "pose": "ledge_pullup", "anchorX": 24, "grip": null},
  "r720_clippy_landing": {"character": "clippy", "pose": "landing", "anchorX": 24, "grip": [38, 20], "front": [[36, 17, 4], [27, 18, 1], [30, 18, 1], [35, 18, 6], [26, 19, 15], [26, 20, 15], [26, 21, 15], [27, 22, 8], [36, 22, 4]]},
  "r720_bonzi_jump_rise": {
    "anchorX": 24,
    "grip": [
      38,
      44
    ],
    "angle": 0,
    "pose": "jump_rise",
    "character": "bonzi",
    "source": {
      "path": "sourceart/r720/movement/bonzi-motion-sheet.png",
      "crop": [
        48,
        17,
        247,
        241
      ],
      "torsoX": 177,
      "scale": 0.16
    }
  },
  // R729: -0.6, not straight up: there the launcher covered his face.
  "r720_bonzi_jump_apex": {
    "anchorX": 24,
    "grip": [
      37,
      36
    ],
    "angle": -0.6,
    "pose": "jump_apex",
    "character": "bonzi",
    "source": {
      "path": "sourceart/r720/movement/bonzi-motion-sheet.png",
      "crop": [
        383,
        23,
        227,
        236
      ],
      "torsoX": 503,
      "scale": 0.16
    }
  },
  "r720_bonzi_jump_fall": {
    "anchorX": 24,
    "grip": [
      41,
      42
    ],
    "angle": 0,
    "pose": "jump_fall",
    "character": "bonzi",
    "source": {
      "path": "sourceart/r720/movement/bonzi-motion-sheet.png",
      "crop": [
        731,
        31,
        217,
        252
      ],
      "torsoX": 814,
      "scale": 0.16
    }
  },
  "r720_bonzi_air_neutral": {
    "anchorX": 24,
    "grip": [
      35,
      48
    ],
    "angle": 0,
    "pose": "air_neutral",
    "character": "bonzi",
    "source": {
      "path": "sourceart/r720/movement/bonzi-motion-sheet.png",
      "crop": [
        1069,
        21,
        172,
        250
      ],
      "torsoX": 1149,
      "scale": 0.16
    }
  },
  "r720_bonzi_air_fire": {
    "anchorX": 24,
    "grip": [
      40,
      42
    ],
    "angle": 0,
    "pose": "air_fire",
    "character": "bonzi",
    "source": {
      "path": "sourceart/r720/movement/bonzi-motion-sheet.png",
      "crop": [
        71,
        319,
        210,
        248
      ],
      "torsoX": 157,
      "scale": 0.16
    }
  },
  "r720_bonzi_air_fire_up": {
    "anchorX": 24,
    "grip": [
      41,
      31
    ],
    "angle": -0.7853981633974483,
    "pose": "air_fire_up",
    "character": "bonzi",
    "source": {
      "path": "sourceart/r720/movement/bonzi-motion-sheet.png",
      "crop": [
        382,
        316,
        237,
        251
      ],
      "torsoX": 481,
      "scale": 0.16
    }
  },
  "r720_bonzi_air_fire_down": {
    "anchorX": 24,
    "grip": [
      42,
      49
    ],
    "angle": 0.7853981633974483,
    "pose": "air_fire_down",
    "character": "bonzi",
    "source": {
      "path": "sourceart/r720/movement/bonzi-motion-sheet.png",
      "crop": [
        681,
        334,
        254,
        236
      ],
      "torsoX": 787,
      "scale": 0.16
    }
  },
  "r720_bonzi_air_fire_recoil": {
    "anchorX": 24,
    "grip": [
      39,
      42
    ],
    "angle": 0,
    "pose": "air_fire_recoil",
    "character": "bonzi",
    "source": {
      "path": "sourceart/r720/movement/bonzi-motion-sheet.png",
      "crop": [
        1048,
        334,
        211,
        236
      ],
      "torsoX": 1131,
      "scale": 0.16
    }
  },
  "r720_bonzi_climb_1": {
    "anchorX": 24,
    "grip": null,
    "angle": 0,
    "pose": "climb_1",
    "character": "bonzi",
    "source": {
      "path": "sourceart/r720/movement/climb-cycle-sheet.png",
      "crop": [
        127,
        467,
        253,
        407
      ],
      "torsoX": 250,
      "scale": 0.105
    }
  },
  "r720_bonzi_climb_2": {
    "anchorX": 24,
    "grip": null,
    "angle": 0,
    "pose": "climb_2",
    "character": "bonzi",
    "source": {
      "path": "sourceart/r720/movement/climb-cycle-sheet.png",
      "crop": [
        533,
        505,
        274,
        350
      ],
      "torsoX": 671,
      "scale": 0.105
    }
  },
  "r720_bonzi_climb_3": {
    "anchorX": 24,
    "grip": null,
    "angle": 0,
    "pose": "climb_3",
    "character": "bonzi",
    "source": {
      "path": "sourceart/r720/movement/climb-cycle-sheet.png",
      "crop": [
        974,
        467,
        248,
        405
      ],
      "torsoX": 1096,
      "scale": 0.105
    }
  },
  "r720_bonzi_climb_4": {
    "anchorX": 24,
    "grip": null,
    "angle": 0,
    "pose": "climb_4",
    "character": "bonzi",
    "source": {
      "path": "sourceart/r720/movement/climb-cycle-sheet.png",
      "crop": [
        1396,
        518,
        263,
        350
      ],
      "torsoX": 1520,
      "scale": 0.105
    }
  },
  "r720_bonzi_climb_fire": {
    "anchorX": 24,
    "grip": [
      40,
      40
    ],
    "angle": 0,
    "pose": "climb_fire",
    "character": "bonzi",
    "source": {
      "path": "sourceart/r720/movement/bonzi-motion-sheet.png",
      "crop": [
        64,
        910,
        225,
        283
      ],
      "torsoX": 164,
      "scale": 0.16
    }
  },
  "r720_bonzi_ledge_hang": {
    "anchorX": 24,
    "grip": null,
    "angle": 0,
    "pose": "ledge_hang",
    "character": "bonzi",
    "source": {
      "path": "sourceart/r720/movement/bonzi-motion-sheet.png",
      "crop": [
        399,
        916,
        174,
        262
      ],
      "torsoX": 478,
      "scale": 0.16
    }
  },
  "r720_bonzi_ledge_pullup": {
    "anchorX": 24,
    "grip": null,
    "angle": 0,
    "pose": "ledge_pullup",
    "character": "bonzi",
    "source": {
      "path": "sourceart/r720/movement/bonzi-motion-sheet.png",
      "crop": [
        713,
        918,
        210,
        207
      ],
      "torsoX": 817,
      "scale": 0.16
    }
  },
  "r720_bonzi_landing": {
    "anchorX": 24,
    "grip": [
      40,
      48
    ],
    "angle": 0,
    "pose": "landing",
    "character": "bonzi",
    "source": {
      "path": "sourceart/r720/movement/bonzi-motion-sheet.png",
      "crop": [
        1037,
        962,
        222,
        217
      ],
      "torsoX": 1133,
      "scale": 0.16
    }
  }
};
