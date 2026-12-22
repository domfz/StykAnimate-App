//! The Tween tab's engine commands on a layer sheet: `sheetBakeInbetweens` turns the inbetweens of a segment into real
//! keys at the poses of its source ticks (holds and custom curves), marks only the keys it wrote `tweened`, leaves
//! drawn keys alone, and is one undo step; `sheetMarkTweened` sets and clears that mark. The sheet is the recorded one
//! of three figures keyed at ticks 0 and 6 (`tests/edit/figures-sheet.reference.json`).

use styk_doc::Value;
use styk_edit::session::Session;

fn json(text: &str) -> Value { styk_doc::json::parse(text.as_bytes()).unwrap() }

fn session() -> Session {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/edit/figures-sheet.reference.json");
    let reference = styk_doc::json::parse(&std::fs::read(path).unwrap()).unwrap();
    let first = reference.get("steps").unwrap().item(0).unwrap();
    let mut state = first.get("state").unwrap().as_obj().unwrap().clone();
    for (key, value) in reference.get("editor").unwrap().as_obj().unwrap().iter() { state.set(key, value.clone()); }
    Session::start(json(first.get("document").unwrap().as_str().unwrap()), &styk_doc::json::to_string(&Value::object(state))).unwrap()
}

fn ok(session: &mut Session, method: &str, args: &str) -> Value {
    let answer = json(&session.call(method, args, "null"));
    assert_eq!(answer.get("status").and_then(Value::as_str), Some("ok"), "{method} {args}: {answer:?}");
    answer.get("result").cloned().unwrap_or(Value::Null)
}

fn text(session: &Session) -> String { styk_doc::json::to_string(session.report()) }

/// The objects of the frame shown at `tick` (fractional ticks are inbetweens), as JSON text: the pose to compare.
fn pose(session: &mut Session, tick: f64) -> String {
    let frame = json(&session.query("frame", "{}", &format!(r#"{{"tick":{tick},"frameIndex":0}}"#)).unwrap());
    styk_doc::json::to_string(frame.get("objects").unwrap_or(&frame))
}

/// The ticks of the first layer's keys, with a `*` on those marked `tweened`.
fn keys(session: &Session) -> Vec<String> {
    let keys = session.report().path(&["_styk", "layerSheet", "tracks", "layer-1", "keys"]).unwrap();
    keys.elements().unwrap().iter().map(|key| {
        let tick = key.get("tick").and_then(Value::as_f64).unwrap();
        format!("{tick}{}", if key.get("tweened").is_some_and(Value::truthy) { "*" } else { "" })
    }).collect()
}

/// Keys 0 and 6 eased linearly, so an inbetween's pose is the straight mix the sources below ask for.
fn linear() -> Session {
    let mut session = session();
    ok(&mut session, "sheetSetEasing", r#"[["layer-1"],0,0,{"interpolation":"linear"}]"#);
    session
}

#[test]
fn baking_writes_the_source_poses_as_tweened_keys_in_one_undo_step() {
    let mut session = linear();
    // A hold on the start pose, then the poses of ticks 2, 4.5 and 6 (an early arrival).
    let sources = [0.0, 2.0, 4.5, 6.0, 6.0];
    let wanted: Vec<String> = sources.iter().map(|&tick| pose(&mut session, tick)).collect();
    assert!(wanted[0] != wanted[2] && wanted[1] != wanted[2] && wanted[2] != wanted[3] && wanted[0].contains('['), "the poses differ: {}", wanted[0]);
    let before = text(&session);
    let changed = ok(&mut session, "sheetBakeInbetweens", r#"[["layer-1"],0,6,{"sources":[0,2,4.5,6,6]}]"#);
    assert_eq!(changed.as_bool(), Some(true));
    assert_eq!(keys(&session), ["0", "1*", "2*", "3*", "4*", "5*", "6"]);
    for (index, wanted) in wanted.iter().enumerate() {
        assert_eq!(&pose(&mut session, index as f64 + 1.0), wanted, "tick {} takes the pose of tick {}", index + 1, sources[index]);
    }
    ok(&mut session, "undo", "[]");
    assert_eq!(text(&session), before, "one undo takes the whole tween back");
    ok(&mut session, "redo", "[]");
    assert_eq!(keys(&session), ["0", "1*", "2*", "3*", "4*", "5*", "6"]);
}

#[test]
fn baking_without_sources_keeps_the_motion_and_leaves_drawn_keys_unmarked() {
    let mut session = linear();
    ok(&mut session, "sheetInsertKey", r#"[["layer-1"],3]"#);
    let wanted: Vec<String> = (1..6).map(|tick| pose(&mut session, tick as f64)).collect();
    ok(&mut session, "sheetBakeInbetweens", r#"[["layer-1"],0,6,{}]"#);
    assert_eq!(keys(&session), ["0", "1*", "2*", "3", "4*", "5*", "6"], "the drawn key at 3 is not a tween frame");
    for (index, wanted) in wanted.iter().enumerate() {
        assert_eq!(&pose(&mut session, index as f64 + 1.0), wanted, "tick {}", index + 1);
    }
    // A segment with no inbetween, or sources of the wrong length, are no-ops or fall back to each tick's own pose.
    assert_eq!(ok(&mut session, "sheetBakeInbetweens", r#"[["layer-1"],0,1,{}]"#).as_bool(), Some(false));
}

#[test]
fn marking_sets_and_clears_the_tween_mark() {
    let mut session = linear();
    ok(&mut session, "sheetBakeInbetweens", r#"[["layer-1"],0,6,{}]"#);
    assert_eq!(ok(&mut session, "sheetMarkTweened", r#"[["layer-1"],2,3,false]"#).as_bool(), Some(true));
    assert_eq!(keys(&session), ["0", "1*", "2", "3", "4*", "5*", "6"]);
    assert_eq!(ok(&mut session, "sheetMarkTweened", r#"[["layer-1"],2,3,false]"#).as_bool(), Some(false), "nothing left to clear");
    ok(&mut session, "undo", "[]");
    assert_eq!(keys(&session), ["0", "1*", "2*", "3*", "4*", "5*", "6"]);
    ok(&mut session, "sheetMarkTweened", r#"[["layer-1"],0,6,true]"#);
    assert_eq!(keys(&session), ["0*", "1*", "2*", "3*", "4*", "5*", "6*"]);
}
