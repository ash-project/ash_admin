# SPDX-FileCopyrightText: 2020 Zach Daniel
# SPDX-FileCopyrightText: 2020 ash_admin contributors <https://github.com/ash-project/ash_admin/graphs/contributors>
#
# SPDX-License-Identifier: MIT

defmodule AshAdmin.Components.Resource.Helpers.FormatHelper do
  @moduledoc false

  def format_attribute(formats, record, attribute) do
    default = default_formatter(attribute)
    {mod, func, args} = Keyword.get(formats || [], attribute.name, default)

    record
    |> Map.get(attribute.name)
    |> then(&apply(mod, func, [&1] ++ args))
  end

  @doc false
  def format_array(nil), do: ""
  def format_array([]), do: ""

  def format_array(list) when is_list(list) do
    iodata =
      list
      |> Enum.map(&item_to_iodata/1)
      |> Enum.intersperse(", ")

    {:safe, iodata}
  end

  def format_array(other), do: Phoenix.HTML.Safe.to_iodata(other)

  @doc false
  def format_value(%DateTime{} = datetime) do
    if AshAdmin.timezone_picker?() do
      datetime(datetime)
    else
      Phoenix.HTML.Safe.to_iodata(datetime)
    end
  end

  def format_value(%Ash.Range{} = range), do: range(range)
  def format_value(value), do: Phoenix.HTML.Safe.to_iodata(value)

  @doc """
  Renders an `Ash.Range` in interval notation, such as `[2026-12-05T13:19:59Z, ∞)`. Each bound
  is rendered as a single value would be, so `DateTime` bounds follow the time zone picker.
  """
  def range(%Ash.Range{empty?: true}), do: {:safe, "empty"}

  def range(%Ash.Range{lower: lower, upper: upper, bounds: bounds}) do
    [lower_bracket, upper_bracket] = bounds |> Atom.to_string() |> String.graphemes()

    {:safe,
     [
       lower_bracket,
       range_bound(lower, "-∞"),
       ", ",
       range_bound(upper, "∞"),
       upper_bracket
     ]}
  end

  defp range_bound(nil, unbounded), do: unbounded
  defp range_bound(value, _unbounded), do: item_to_iodata(value)

  @doc """
  Renders a `DateTime` as a `<time>` element. The text is the stored value, as before, and the
  browser rewrites it in the time zone picked in the sidebar (see `TimezonePicker` in app.js).
  Only used when the time zone picker is enabled (`config :ash_admin, :timezone_picker, true`).
  """
  def datetime(%DateTime{} = datetime) do
    iso8601 = DateTime.to_iso8601(datetime)

    {:safe, attributes} =
      Phoenix.HTML.attributes_escape(datetime: iso8601, title: iso8601, "data-utc-datetime": true)

    {:safe, ["<time", attributes, ">", Phoenix.HTML.Safe.to_iodata(datetime), "</time>"]}
  end

  defp default_formatter(%{type: {:array, _}}), do: {__MODULE__, :format_array, []}
  defp default_formatter(_), do: {__MODULE__, :format_value, []}

  defp item_to_iodata(%DateTime{} = item) do
    if AshAdmin.timezone_picker?() do
      item |> datetime() |> elem(1)
    else
      Phoenix.HTML.Safe.to_iodata(item)
    end
  end

  defp item_to_iodata(%Ash.Range{} = item), do: item |> range() |> elem(1)
  defp item_to_iodata(item) when is_binary(item), do: Phoenix.HTML.Safe.to_iodata(item)
  defp item_to_iodata(item) when is_list(item), do: Phoenix.HTML.Safe.to_iodata(inspect(item))

  defp item_to_iodata(item) do
    Phoenix.HTML.Safe.to_iodata(item)
  rescue
    _ -> Phoenix.HTML.Safe.to_iodata(inspect(item))
  end
end
