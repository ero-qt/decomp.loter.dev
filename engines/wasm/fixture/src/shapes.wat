;; the WebAssembly fixture, which the tests build with and without a name section
(module
  (type $shape (func (param i32 i32) (result i32)))
  (import "env" "log" (func $log (param i32 i32)))
  (import "env" "scale" (global $scale i32))
  (table $handlers 2 funcref)
  (memory $heap 1)
  (global $count (mut i32) (i32.const 0))
  (func $area (type $shape) (param $width i32) (param $height i32) (result i32)
    local.get $width
    local.get $height
    i32.mul
    global.get $scale
    i32.mul)
  (func $perimeter (type $shape) (param $width i32) (param $height i32) (result i32)
    (local $sum i32)
    block $done
      local.get $width
      local.get $height
      i32.add
      local.set $sum
      br $done
    end
    local.get $sum
    local.get $sum
    i32.add)
  (func $describe (param $width i32) (param $height i32) (result i32)
    global.get $count
    i32.const 1
    i32.add
    global.set $count
    i32.const 0
    i32.const 9
    call $log
    local.get $width
    local.get $height
    call $area
    local.get $width
    local.get $height
    i32.const 1
    call_indirect (type $shape)
    i32.add)
  (func (result i32)
    i32.const 7)
  (elem (i32.const 0) func $area $perimeter)
  (export "area" (func $area))
  (export "describe" (func $describe))
  (export "memory" (memory $heap))
  (data (i32.const 0) "h\c3\a9llo \e2\9c\93")
  (data (i32.const 16) "rectangle")
  (data (i32.const 32) "a long note that the engine cuts, 0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789"))
