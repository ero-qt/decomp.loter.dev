namespace Shapes;

public class Square : Shape
{
	private int side;

	public Square()
	{
		// Shares its code with Circle.Circle, Square.Clear.
		return;
	}

	public int Side
	{
		get
		{
			// Shares its code with Circle.get_Radius.
			return *(int *)((long)this + 0x18);
		}
	}

	public static int Bigger(int first, int second)
	{
		// Shares its code with Circle.Larger.
		if (second < first) {
			second = first;
		}
		return second;
	}

	public static Square Build()
	{
		Square pSVar1;

		pSVar1 = new Square();
		return pSVar1;
	}

	public void Clear()
	{
		// Shares its code with Circle.Circle, Square.Square.
		return;
	}

	public static Square Make()
	{
		Square __this;

		__this = new Square();
		return __this;
	}

	public int Twice()
	{
		int iVar1;

		iVar1 = this.Side;
		return iVar1 * 2;
	}

	public int Widest(int other)
	{
		int iVar1;

		iVar1 = shared_0(other, 3);
		return iVar1;
	}
}
