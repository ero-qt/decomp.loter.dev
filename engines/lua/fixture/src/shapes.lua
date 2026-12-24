local Shape = {}
Shape.__index = Shape

local greeting = "héllo ✓"
local corners = { triangle = 3, square = 4 }

local function multiply(left, right)
    return left * right
end

local function sum(...)
    local total = 0
    for index = 1, select("#", ...) do
        total = total + select(index, ...)
    end

    return total
end

function Shape.new(width, height)
    return setmetatable({ width = width, height = height }, Shape)
end

function Shape:area()
    return multiply(self.width, self.height)
end

function Shape:scale(factor)
    self.width = self.width * factor
    self.height = self.height * factor
end

function makeCounter(count)
    return function(step)
        count = count + step
        return count
    end
end

function describe(shape)
    local rows = { greeting, "half perimeter: " .. sum(shape.width, shape.height) }
    for name, amount in pairs(corners) do
        rows[#rows + 1] = name .. ": " .. amount
    end

    return table.concat(rows, "\n")
end

return Shape
